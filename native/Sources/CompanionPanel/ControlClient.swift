import Darwin
import Foundation

enum ControlFailure: LocalizedError {
    case configuration, unavailable, malformed, timeout, rejected
    var errorDescription: String? {
        switch self {
        case .configuration: return "The control launcher or state directory is unavailable. Check the app installation."
        case .unavailable: return "Cannot reach the local broker. Check that the fixture broker is running."
        case .malformed: return "The broker response could not be verified. Refresh the panel."
        case .timeout: return "The control request timed out. Check the broker status."
        case .rejected: return "The broker declined this control request. Refresh the current state."
        }
    }
}

struct ControlClient {
    let python: URL?
    let entry: URL?
    let prefix: [String]
    let validArguments: Bool

    init() {
        let setting = Bundle.main.object(forInfoDictionaryKey: "CompanionPython") as? String
        if let path = setting, path.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: path) {
            python = URL(fileURLWithPath: path)
        } else {
            python = nil
        }
        entry = Bundle.main.url(forResource: "control", withExtension: "py")
        let args = Array(CommandLine.arguments.dropFirst())
        let indices = args.indices.filter { args[$0] == "--state-dir" }
        if let i = indices.first, indices.count == 1, i + 1 < args.count, args[i + 1].hasPrefix("/") {
            prefix = ["--state-dir", args[i + 1], "control"]
            validArguments = true
        } else {
            prefix = ["control"]
            validArguments = indices.isEmpty
        }
    }

    func run(_ words: [String]) async throws -> Data {
        guard validArguments, let python, let entry else { throw ControlFailure.configuration }
        let commandArgs = ["-I", "-B", entry.path] + prefix + words
        return try await Task.detached(priority: .userInitiated) {
            let environment = ["HOME=" + FileManager.default.homeDirectoryForCurrentUser.path,
                               "PATH=/usr/bin:/bin", "LANG=C"]
            let data = try runChild(path: python.path, arguments: commandArgs, environment: environment)
            guard data.allSatisfy({ (32...126).contains($0) || $0 == 10 || $0 == 13 || $0 == 9 }),
                  (try? JSONDecoder().decode(Acknowledgement.self, from: data))?.ok == true
            else { throw ControlFailure.malformed }
            return data
        }.value
    }
}

// waitpid owns this child exclusively. It works in a CLI, in an AppKit event
// loop, and in a detached worker without a Foundation termination callback.
private func runChild(path: String, arguments: [String], environment: [String]) throws -> Data {
    var jobs: posix_spawn_file_actions_t?
    var attributes: posix_spawnattr_t?
    guard posix_spawn_file_actions_init(&jobs) == 0 else { throw ControlFailure.unavailable }
    defer { posix_spawn_file_actions_destroy(&jobs) }
    guard posix_spawnattr_init(&attributes) == 0 else { throw ControlFailure.unavailable }
    defer { posix_spawnattr_destroy(&attributes) }

    var pipeFD: [Int32] = [-1, -1]
    guard Darwin.pipe(&pipeFD) == 0 else { throw ControlFailure.unavailable }
    let reader = pipeFD[0]
    var writer = pipeFD[1]
    defer {
        Darwin.close(reader)
        if writer >= 0 { Darwin.close(writer) }
    }
    guard fcntl(reader, F_SETFL, O_NONBLOCK) == 0,
          posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
          posix_spawn_file_actions_addopen(&jobs, STDIN_FILENO, "/dev/null", O_RDONLY, 0) == 0,
          posix_spawn_file_actions_addopen(&jobs, STDERR_FILENO, "/dev/null", O_WRONLY, 0) == 0,
          posix_spawn_file_actions_adddup2(&jobs, writer, STDOUT_FILENO) == 0 else {
        throw ControlFailure.unavailable
    }
    let strings = ([path] + arguments + environment).map { strdup($0) }
    defer { for pointer in strings { free(pointer) } }
    guard strings.allSatisfy({ $0 != nil }) else { throw ControlFailure.unavailable }
    var argv = Array(strings.prefix(1 + arguments.count)) + [nil]
    var envp = Array(strings.suffix(environment.count)) + [nil]
    var pid: pid_t = 0
    guard posix_spawn(&pid, path, &jobs, &attributes, &argv, &envp) == 0 else {
        throw ControlFailure.unavailable
    }
    Darwin.close(writer)
    writer = -1
    var exited = false
    var exitStatus: Int32 = 0
    defer {
        if !exited {
            // Only this worker can reap pid. An exited child cannot have its PID
            // reused before this wait. Kill never targets an unrelated process.
            Darwin.kill(pid, SIGKILL)
            while waitpid(pid, &exitStatus, 0) == -1 && errno == EINTR {}
        }
    }
    let limit = ContinuousClock.now.advanced(by: .seconds(3.5))
    var output = Data()
    var buffer = [UInt8](repeating: 0, count: 8192)
    var eof = false
    while !exited || !eof {
        guard ContinuousClock.now < limit else { throw ControlFailure.timeout }
        if !exited {
            let result = waitpid(pid, &exitStatus, WNOHANG)
            if result == pid { exited = true }
            if result == -1 && errno != EINTR {
                // ECHILD means the PID no longer belongs to this waiter.
                if errno == ECHILD { exited = true }
                throw ControlFailure.unavailable
            }
        }
        if !eof {
            let count = buffer.withUnsafeMutableBytes { Darwin.read(reader, $0.baseAddress, $0.count) }
            if count > 0 {
                guard output.count + count <= 512 * 1024 else { throw ControlFailure.malformed }
                output.append(contentsOf: buffer.prefix(count))
                continue
            }
            if count == 0 { eof = true }
            if count == -1 && errno != EAGAIN && errno != EINTR { throw ControlFailure.unavailable }
        }
        if !exited || !eof { usleep(8_000) }
    }
    guard exitStatus == 0 else { throw ControlFailure.rejected }
    return output
}

private struct Acknowledgement: Decodable { let ok: Bool }

struct Proposal: Decodable, Identifiable, Equatable {
    let taskId, operationId, tabId, profileId, origin, definition, version, state: String
    let ownershipEpoch, connectionEpoch, proposalRevision, stepCount: Int
    var id: String { operationId }
}

struct Effect: Decodable, Identifiable, Equatable {
    let taskId, operationId, stepId, effectRef: String
    var id: String { effectRef }
}

struct BrokerStatus: Decodable {
    struct Operation: Decodable { let operationId, lifecycle: String }
    let boundTaskId, profileId, tabId, origin, owner: String?
    let lastOperation: Operation?
    let latchEnabled, busy: Bool
    let pendingProposals: [Proposal]
    let unresolvedEffects: [Effect]
}

struct Review {
    let proposal: Proposal
    let payload: String

    init(data: Data, matching expected: Proposal) throws {
        struct Envelope: Decodable { let proposal: Proposal }
        let decoded = try JSONDecoder().decode(Envelope.self, from: data).proposal
        guard decoded == expected, let text = String(data: data, encoding: .ascii),
              let dictionary = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let frozen = dictionary["proposal"] as? [String: Any],
              let steps = frozen["steps"] as? [[String: Any]], !steps.isEmpty, steps.count == decoded.stepCount,
              frozen["targetDescriptions"] != nil else { throw ControlFailure.malformed }
        proposal = decoded
        payload = text
    }
}

func displayValue(_ value: String?) -> String {
    guard let value else { return "None" }
    return value.utf16.map { unit in
        switch unit {
        case 0x22: return "\\\""
        case 0x5C: return "\\\\"
        case 0x20...0x7E: return String(UnicodeScalar(unit)!)
        default: return String(format: "\\u%04X", unit)
        }
    }.joined()
}
