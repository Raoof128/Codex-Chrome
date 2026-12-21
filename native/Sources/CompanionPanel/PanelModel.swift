import Foundation
import SwiftUI

@MainActor
final class PanelModel: ObservableObject {
    @Published private(set) var status: BrokerStatus?
    @Published private(set) var reviewed: Review?
    @Published private(set) var working = false
    @Published private(set) var stopping = false
    @Published private(set) var renewing = false
    @Published private(set) var message = "Connecting to the local broker…"
    @Published var taskInput = ""
    @Published var destination = "desktop"

    private let client = ControlClient()
    private var visible = false
    private var generation = 0
    private var statusTicket = 0
    private var watch: Task<Void, Never>?
    private var heartbeat: Task<Void, Never>?
    private var action: Task<Void, Never>?
    private var stopAction: Task<Void, Never>?
    private var lastClose: Task<Void, Never>?

    var usable: Bool { visible && !working && !stopping && status != nil }
    var validTask: Bool {
        let bytes = Array(taskInput.utf8)
        func alphanumeric(_ byte: UInt8) -> Bool {
            (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte)
        }
        guard let first = bytes.first, alphanumeric(first), bytes.count <= 128 else { return false }
        return bytes.dropFirst().allSatisfy { alphanumeric($0) || [45, 46, 58, 95].contains($0) }
    }

    func opened() {
        guard !visible else { return }
        visible = true
        lastClose = nil
        watch = Task {
            while !Task.isCancelled {
                if !working && !stopping { await refresh() }
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
    }

    private func isCurrent(_ stamp: Int) -> Bool { visible && generation == stamp && !stopping }

    private func matches(_ proposal: Proposal) -> Bool {
        guard let state = status else { return false }
        return state.boundTaskId == proposal.taskId && state.tabId == proposal.tabId &&
            state.profileId == proposal.profileId && state.origin == proposal.origin &&
            state.pendingProposals.contains(proposal)
    }

    func canApprove(_ proposal: Proposal) -> Bool {
        usable && reviewed?.proposal == proposal && matches(proposal) &&
            status?.latchEnabled == true && proposal.state == "awaiting_approval"
    }

    private func refresh(completingStop: Bool = false) async {
        statusTicket += 1
        let ticket = statusTicket
        let stamp = generation
        func acceptsResult() -> Bool {
            visible && generation == stamp && ticket == statusTicket && stopping == completingStop
        }
        do {
            let data = try await client.run(["status"])
            let next = try JSONDecoder().decode(BrokerStatus.self, from: data)
            guard acceptsResult() else { return }
            if status == nil && !completingStop { message = "Connected to the local broker." }
            status = next
            if !next.latchEnabled { endHeartbeat() }
            if let frozen = reviewed, !matches(frozen.proposal) { reviewed = nil }
        } catch {
            guard acceptsResult() else { return }
            status = nil
            reviewed = nil
            endHeartbeat()
            message = (error as? ControlFailure)?.localizedDescription ?? ControlFailure.malformed.localizedDescription
        }
    }

    private func endHeartbeat() {
        renewing = false
        heartbeat?.cancel()
        heartbeat = nil
    }

    private func startHeartbeat() {
        endHeartbeat()
        renewing = true
        let stamp = generation
        heartbeat = Task {
            let clock = ContinuousClock()
            var tick = clock.now
            while renewing && isCurrent(stamp) && !Task.isCancelled {
                tick = tick.advanced(by: .seconds(1))
                do {
                    try await clock.sleep(until: tick)
                    guard renewing && isCurrent(stamp) && !Task.isCancelled else { return }
                    _ = try await client.run(["heartbeat"])
                    if tick < clock.now.advanced(by: .seconds(-1)) { tick = clock.now }
                } catch {
                    guard isCurrent(stamp) && !Task.isCancelled else { return }
                    endHeartbeat()
                    reviewed = nil
                    message = "The heartbeat stopped. Check the binding before enabling again."
                }
            }
        }
    }

    private func perform(_ words: [String], success: String, then: @escaping (Data) throws -> String? = { _ in nil }) {
        guard usable else { return }
        // A status read issued before this command can arrive after its acknowledgement.
        statusTicket += 1
        let stamp = generation
        working = true
        action = Task {
            do {
                let result = try await client.run(words)
                guard isCurrent(stamp) else { return }
                message = try then(result) ?? success
            } catch {
                guard isCurrent(stamp) else { return }
                reviewed = nil
                message = (error as? ControlFailure)?.localizedDescription ?? ControlFailure.malformed.localizedDescription
            }
            guard isCurrent(stamp) else { return }
            await refresh()
            guard isCurrent(stamp) else { return }
            working = false
            action = nil
        }
    }

    func bind() {
        guard usable && validTask else { return }
        reviewed = nil
        endHeartbeat()
        perform(["bind", taskInput], success: "Bound the fixture task.")
    }

    func enable() {
        guard usable && status?.boundTaskId != nil && status?.busy == false else { return }
        perform(["enable"], success: "Enabled. This window is renewing the lease.") { _ in self.startHeartbeat(); return nil }
    }

    func review(_ proposal: Proposal) {
        guard usable && matches(proposal) else { return }
        reviewed = nil
        perform(["review", proposal.taskId, proposal.operationId], success: "Retrieved the frozen proposal.") { result in
            guard self.matches(proposal) else { throw ControlFailure.rejected }
            self.reviewed = try Review(data: result, matching: proposal)
            return nil
        }
    }

    func approve(_ frozen: Review) {
        let proposal = frozen.proposal
        guard canApprove(proposal), reviewed?.payload == frozen.payload else { return }
        reviewed = nil
        perform(["approve", proposal.taskId, proposal.operationId, String(proposal.proposalRevision)],
                success: "Approved the displayed revision for execution.")
    }

    func transfer() {
        guard usable, let task = status?.boundTaskId, status?.busy == false,
              destination != status?.owner, ["terminal", "desktop"].contains(destination) else { return }
        reviewed = nil
        endHeartbeat()
        perform(["transfer", task, destination], success: "Transferred ownership. Enable the new binding to continue.")
    }

    func reconcile(_ effect: Effect) {
        guard usable && status?.unresolvedEffects.contains(effect) == true else { return }
        perform(["reconcile", effect.taskId, effect.operationId], success: "Checked the recorded effect.") { data in
            struct Receipt: Decodable { let lifecycle: String }
            switch try JSONDecoder().decode(Receipt.self, from: data).lifecycle {
            case "reconciled_succeeded": return "The application receipt confirmed the effect."
            case "reconciled_failed": return "The application receipt confirmed the effect did not occur."
            case "outcome_unknown": return "The effect remains uncertain after reconciliation."
            default: throw ControlFailure.malformed
            }
        }
    }

    func resolve(_ effect: Effect, decision: String) {
        guard usable, status?.busy == false, status?.unresolvedEffects.contains(effect) == true,
              ["stop_task", "allow_new_plan"].contains(decision) else { return }
        reviewed = nil
        endHeartbeat()
        perform(["resolve", effect.taskId, effect.operationId, decision],
                success: decision == "stop_task" ? "Recorded the uncertainty and stopped the task." : "Recorded the uncertainty and allowed a new plan.")
    }

    @discardableResult
    func stop() -> Task<Void, Never> {
        if let stopAction { return stopAction }
        generation += 1
        endHeartbeat()
        reviewed = nil
        stopping = true
        let previous = action
        action = nil
        working = false
        message = "Sending Stop…"
        let task = Task {
            func sendStop() async -> Bool {
                do {
                    struct Receipt: Decodable { let stopped: Bool }
                    let data = try await client.run(["stop"])
                    return try JSONDecoder().decode(Receipt.self, from: data).stopped
                } catch { return false }
            }
            var confirmed = await sendStop()
            if let previous {
                // An Enable already in transit could finish after the first Stop.
                await previous.value
                confirmed = await sendStop()
            }
            message = confirmed ? "Stop acknowledged. Check activity for any operation finishing." : "Stop acknowledgement unavailable. Heartbeat renewal has ended."
            // Keep the watch loop and user commands out until this status
            // read commits. A newer poll could otherwise discard the result
            // and briefly restore controls with a pre-Stop enabled status.
            if visible { await refresh(completingStop: true) }
            stopping = false
            stopAction = nil
        }
        stopAction = task
        return task
    }

    @discardableResult
    func closeWindow() -> Task<Void, Never> {
        if let lastClose { return lastClose }
        visible = false
        watch?.cancel()
        watch = nil
        let task = stop()
        lastClose = task
        return task
    }
}
