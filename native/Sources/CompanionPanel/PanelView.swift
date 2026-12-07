import SwiftUI

struct PanelView: View {
    @ObservedObject var model: PanelModel
    @State private var resolving: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Image(systemName: "switch.2").font(.title2).accessibilityHidden(true)
                VStack(alignment: .leading) {
                    Text("Operator control").font(.title3.bold())
                    let enabled = model.status?.latchEnabled == true
                    Text(model.stopping ? "Stopping…" : enabled ? "Execution enabled" : model.status == nil ? "Broker unavailable" : "Execution paused")
                        .font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button(role: .destructive) { model.stop() } label: {
                    Label("Stop", systemImage: "stop.fill").frame(minWidth: 66)
                }
                .buttonStyle(.borderedProminent).tint(.red).controlSize(.large)
                .keyboardShortcut(".", modifiers: .command)
                .accessibilityHint("Revokes the current execution lease")
            }
            .padding()
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    binding
                    ownership
                    proposals
                    if let frozen = model.reviewed { frozenReview(frozen) }
                    if let effects = model.status?.unresolvedEffects, !effects.isEmpty {
                        GroupBox("Unresolved effects") {
                            VStack(alignment: .leading, spacing: 12) {
                                ForEach(effects) { effect in effectRow(effect) }
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(6)
                        }
                    }
                }.padding()
            }
            Divider()
            Text(verbatim: model.message).font(.callout).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }
        .frame(minWidth: 565, minHeight: 460)
        .onAppear { model.opened() }
        .onDisappear { model.closeWindow() }
    }

    private func field(_ label: String, _ value: String?) -> some View {
        GridRow {
            Text(verbatim: label).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
            Text(verbatim: displayValue(value)).font(.system(.body, design: .monospaced)).textSelection(.enabled)
        }
    }

    private var binding: some View {
        GroupBox("Browser binding") {
            VStack(alignment: .leading, spacing: 12) {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 5) {
                    field("Task", model.status?.boundTaskId)
                    field("Trusted browser origin", model.status?.origin)
                    field("Profile", model.status?.profileId)
                    field("Tab", model.status?.tabId)
                    field("Last operation", model.status?.lastOperation?.operationId)
                    field("Operation state", model.status?.lastOperation?.lifecycle)
                    field("Activity", model.status.map { $0.busy ? "Busy" : "Idle" })
                }
                HStack {
                    TextField("Task ID", text: $model.taskInput).textFieldStyle(.roundedBorder)
                        .accessibilityLabel("Task ID to bind").onSubmit { model.bind() }
                    Button("Bind task") { model.bind() }
                        .disabled(!model.usable || !model.validTask || model.status?.busy == true)
                    Button("Enable") { model.enable() }
                        .disabled(!model.usable || model.renewing || model.status?.boundTaskId == nil || model.status?.busy == true)
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(6)
        }
    }

    private var ownership: some View {
        GroupBox("Ownership") {
            HStack {
                Text(verbatim: "Current owner · " + displayValue(model.status?.owner)).textSelection(.enabled)
                Spacer()
                Picker("Transfer to", selection: $model.destination) {
                    Text("Terminal").tag("terminal")
                    Text("Desktop").tag("desktop")
                }.fixedSize()
                Button("Transfer") { model.transfer() }
                    .disabled(!model.usable || model.status?.boundTaskId == nil || model.status?.busy == true || model.destination == model.status?.owner)
            }.padding(6)
        }
    }

    private var proposals: some View {
        GroupBox("Pending proposals") {
            VStack(alignment: .leading, spacing: 8) {
                let items = model.status?.pendingProposals ?? []
                if items.isEmpty {
                    Text(model.status == nil ? "Waiting for status." : "No pending proposals.").foregroundStyle(.secondary)
                }
                ForEach(items) { proposal in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(verbatim: displayValue(proposal.definition) + " · revision " + String(proposal.proposalRevision))
                            Text(verbatim: displayValue(proposal.operationId) + " · " + displayValue(proposal.state))
                                .font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                        Spacer()
                        Button("Review") { model.review(proposal) }.disabled(!model.usable)
                    }
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(6)
        }
    }

    private func frozenReview(_ frozen: Review) -> some View {
        GroupBox("Frozen proposal") {
            VStack(alignment: .leading, spacing: 10) {
                Text(verbatim: "Trusted browser origin · " + displayValue(model.status?.origin)).font(.subheadline.bold())
                Text("The following JSON contains the proposed steps and page-supplied target descriptions.")
                    .font(.callout).foregroundStyle(.secondary)
                ScrollView([.horizontal, .vertical]) {
                    Text(verbatim: frozen.payload).font(.system(.callout, design: .monospaced))
                        .fixedSize(horizontal: true, vertical: true).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(8)
                }.frame(height: 230).background(Color(nsColor: .textBackgroundColor))
                Button("Approve revision \(frozen.proposal.proposalRevision)") { model.approve(frozen) }
                    .disabled(!model.canApprove(frozen.proposal))
            }.frame(maxWidth: .infinity, alignment: .leading).padding(6)
        }
    }

    private func effectRow(_ effect: Effect) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: "Task " + displayValue(effect.taskId) + " · Step " + displayValue(effect.stepId))
            Text(verbatim: displayValue(effect.operationId) + " · " + displayValue(effect.effectRef))
                .font(.caption.monospaced()).textSelection(.enabled)
            HStack {
                Button("Reconcile") { resolving = nil; model.reconcile(effect) }
                Button("Resolve manually…") { resolving = effect.effectRef }
            }
            if resolving == effect.effectRef {
                Text("The previous effect may have occurred. Allowing a new plan can repeat it.")
                HStack {
                    Button("Stop task") { resolving = nil; model.resolve(effect, decision: "stop_task") }
                    Button("Allow a new plan") { resolving = nil; model.resolve(effect, decision: "allow_new_plan") }
                    Button("Cancel") { resolving = nil }
                }
            }
        }.disabled(!model.usable || model.status?.busy == true)
    }
}
