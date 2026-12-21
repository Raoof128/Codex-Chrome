// Compile this entry point into a disposable bundle, never into the shipping app.
// The Node fixture grader checks the complete proposal before asking for approval.
import Foundation
import SwiftUI

@main
struct PanelSmoke {
    enum Failure: Error { case state, timeout, unexpected }

    @MainActor
    static func wait(_ test: () -> Bool) async throws {
        for _ in 0..<160 {
            if test() { return }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        throw Failure.timeout
    }

    @MainActor
    static func main() async {
        let parent = Bundle.main.bundleURL.deletingLastPathComponent()
        // This driver may only address a private smoke broker beside its own
        // temporary bundle. Never fall back to the operator's default directory.
        guard parent.lastPathComponent.hasPrefix("cc-sm-"),
              CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--state-dir",
              URL(fileURLWithPath: CommandLine.arguments[2]).resolvingSymlinksInPath().path ==
                parent.appendingPathComponent("state").resolvingSymlinksInPath().path else { exit(2) }

        let model = PanelModel()
        let view = PanelView(model: model)
        model.opened()
        defer { _ = view.body }
        do {
            try await wait { model.usable }
            while let line = await Task.detached(operation: { readLine() }).value {
                let args = try JSONDecoder().decode([String].self, from: Data(line.utf8))
                var reply = #"{"ok":true}"#
                switch args.first {
                case "bind" where args.count == 2:
                    model.taskInput = "bad task"
                    guard !model.validTask else { throw Failure.unexpected }
                    model.taskInput = args[1]
                    model.bind()
                    try await wait { model.usable && model.status?.boundTaskId == args[1] }
                case "enable":
                    model.enable()
                    try await wait { model.usable && model.renewing && model.status?.latchEnabled == true }
                case "review" where args.count == 3:
                    try await wait { model.status?.pendingProposals.contains { $0.operationId == args[2] } == true }
                    guard let target = model.status?.pendingProposals.first(where: { $0.operationId == args[2] }),
                          target.taskId == args[1], !model.canApprove(target) else { throw Failure.state }
                    model.review(target)
                    try await wait { model.canApprove(target) }
                    guard let frozen = model.reviewed else { throw Failure.state }
                    reply = frozen.payload
                case "approve" where args.count == 4:
                    guard let frozen = model.reviewed, model.canApprove(frozen.proposal),
                          frozen.proposal.taskId == args[1], frozen.proposal.operationId == args[2],
                          String(frozen.proposal.proposalRevision) == args[3] else { throw Failure.state }
                    model.approve(frozen)
                    try await wait { model.usable && model.reviewed == nil && model.message.hasPrefix("Approved") }
                case "transfer" where args.count == 3:
                    try await wait { model.usable && model.status?.latchEnabled == false }
                    guard model.status?.boundTaskId == args[1] else { throw Failure.state }
                    model.destination = args[2]
                    model.transfer()
                    try await wait { model.usable && model.status?.owner == args[2] }
                case "stop":
                    let stopped = model.stop()
                    guard model.stopping, !model.usable, !model.renewing else { throw Failure.state }
                    await stopped.value
                    guard !model.stopping, !model.renewing, model.status?.latchEnabled == false,
                          model.message.hasPrefix("Stop acknowledged") else { throw Failure.state }
                case "close":
                    await model.closeWindow().value
                    guard !model.usable, !model.renewing,
                          model.message.hasPrefix("Stop acknowledged") else { throw Failure.state }
                default:
                    throw Failure.unexpected
                }
                // The broker may pretty-print a review over multiple lines.
                // Keep the original frozen response in the model for approval.
                let value = try JSONSerialization.jsonObject(with: Data(reply.utf8))
                let frame = try JSONSerialization.data(withJSONObject: value)
                FileHandle.standardOutput.write(frame + Data([10]))
                if args.first == "close" { return }
            }
            await model.closeWindow().value
        } catch {
            FileHandle.standardError.write(Data("Fixture panel failed: \(error) · \(model.message)\n".utf8))
            await model.closeWindow().value
            exit(1)
        }
    }
}
