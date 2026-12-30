import SwiftUI

struct PanelView: View {
    @ObservedObject var model: PanelModel
    @State private var resolving: String?
    @State private var detailsVisible = false

    private var canBind: Bool {
        model.usable && model.validTask && model.status?.busy == false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "terminal").font(.title2.weight(.medium))
                    .foregroundStyle(Color.white).frame(width: 38, height: 38)
                    .background(Color(red: 0.012, green: 0.412, blue: 0.631), in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Operator control").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    let enabled = model.status?.latchEnabled == true
                    HStack(spacing: 6) {
                        Circle().fill(enabled && !model.stopping ? Color(red: 0.22, green: 0.741, blue: 0.973) : Color.secondary)
                            .frame(width: 7, height: 7).accessibilityHidden(true)
                        Text(model.stopping ? "Stopping…" : enabled ? "Execution enabled" : model.status == nil ? "Broker unavailable" : "Execution paused")
                            .font(.callout).foregroundStyle(.secondary)
                    }
                }
                Spacer()
                Button(role: .destructive) { model.stop() } label: {
                    Label("Stop", systemImage: "stop.fill").frame(minWidth: 66)
                }
                .buttonStyle(.borderedProminent).tint(.red).controlSize(.large)
                .keyboardShortcut(".", modifiers: .command)
                .accessibilityHint("Revokes the current execution lease")
            }
            .padding(.horizontal, 20).padding(.vertical, 16)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let effects = model.status?.unresolvedEffects, !effects.isEmpty {
                        GroupBox("Unresolved effects") {
                            VStack(alignment: .leading, spacing: 12) {
                                ForEach(effects) { effect in effectRow(effect) }
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(6)
                        }
                    }
                    binding
                    if let frozen = model.reviewed { frozenReview(frozen) }
                    proposals
                    ownership
                }.padding(20)
            }
            Divider()
            HStack(spacing: 9) {
                if model.working || model.stopping {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "info.circle").foregroundStyle(.secondary).accessibilityHidden(true)
                }
                Text(verbatim: model.message).font(.callout).textSelection(.enabled)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 13)
        }
        .frame(minWidth: 565, minHeight: 460)
        .onAppear { model.opened() }
        .onDisappear { model.closeWindow() }
    }

    private func field(_ label: String, _ value: String?) -> some View {
        GridRow {
            Text(verbatim: label).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
            Text(verbatim: displayValue(value)).font(.system(.body, design: .monospaced))
                .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        }
    }

    private var binding: some View {
        GroupBox("Browser binding") {
            VStack(alignment: .leading, spacing: 12) {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 5) {
                    field("Task", model.status?.boundTaskId)
                    field("Trusted browser origin", model.status?.origin)
                    field("Activity", model.status.map { $0.busy ? "Busy" : "Idle" })
                }
                DisclosureGroup("Profile and operation details", isExpanded: $detailsVisible) {
                    Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 5) {
                        field("Profile", model.status?.profileId)
                        field("Tab", model.status?.tabId)
                        field("Last operation", model.status?.lastOperation?.operationId)
                        field("Operation state", model.status?.lastOperation?.lifecycle)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                }
                Divider()
                HStack {
                    TextField("Task ID", text: $model.taskInput).textFieldStyle(.roundedBorder)
                        .accessibilityLabel("Task ID to bind").onSubmit { if canBind { model.bind() } }
                    Button("Bind task") { model.bind() }
                        .disabled(!canBind)
                    Button("Enable") { model.enable() }
                        .disabled(!model.usable || model.renewing || model.status?.boundTaskId == nil || model.status?.busy == true)
                }.controlSize(.large)
                if !model.taskInput.isEmpty && !model.validTask {
                    Text("Start with a letter or digit. Use up to 128 letters, digits, periods, colons, hyphens or underscores.")
                        .font(.callout).foregroundStyle(.secondary)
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
                ScrollView {
                    Text(verbatim: frozen.payload).font(.system(.callout, design: .monospaced))
                        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(8)
                }.frame(height: 230).background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 7))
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
