import {
  BridgeCreateInputSchema, BridgeUpdateInputSchema, BridgeRetargetInputSchema, BridgeStateInputSchema,
  BridgeHandleClaimInputSchema, BridgeListenInputSchema, BridgeConnectionBeginInputSchema,
  BridgeConnectionOfferInputSchema, BridgeConnectionWithdrawInputSchema, BridgeConnectionRemoveInputSchema, BridgeConversationCreateInputSchema, BridgeGroupForkInputSchema,
  BridgeHandoverOfferInputSchema, BridgeHandoverSettleInputSchema,
  BridgeInviteParticipantSchema, BridgeLinkBeginInputSchema, BridgeLinkRevokeInputSchema,
  BridgeMemoryProposalResolveInputSchema, BridgeParticipantUpdateInputSchema, BridgeWorkStartInputSchema,
  BridgeAskOpenInputSchema, BridgeAskConsumeInputSchema,
  BridgePostApprovalOpenInputSchema, BridgePostApprovalConsumeInputSchema, BridgePostApprovalPolicySetInputSchema,
  ComeBackSetInputSchema,
  LabelArchiveInputSchema, LabelCreateInputSchema, LabelUpdateInputSchema, RecordCraftApprovalInputSchema,
  LoopCreateInputSchema, LoopUpdateInputSchema, LoopEnableInputSchema, LoopDisableInputSchema, LoopPauseInputSchema,
  LoopResumeInputSchema, LoopRunNowInputSchema, LoopRunStopInputSchema, LoopSchedulePreviewInputSchema,
} from '@tm8/contract';
import { ToolCreateInputSchema, ToolUpdateInputSchema, ToolConfigSetInputSchema, ToolConfigUnsetInputSchema, ToolSecretBindInputSchema, ToolSecretUnbindInputSchema, ToolRunInputSchema } from '@tm8/contract';
import {
  WorkspaceCommandInputSchema,
  WorkspaceCreateInputSchema,
  WorkspaceDraftPatchInputSchema,
  WorkspacePromptsResolveInputSchema,
  CraftWorkspaceCommandInputSchema,
  WorkspaceReorderInputSchema,
  WorkspaceSwitchInputSchema,
  WorkspaceUpdateInputSchema,
} from '@tm8/contract';
import { McpCredentialCommandInputSchema, McpCredentialRevokeAllInputSchema, McpCredentialCreateInputSchema, McpCredentialRotateInputSchema, McpCredentialShareInputSchema, McpOAuthBeginInputSchema, McpOAuthCallbackInputSchema, McpProxyRequestInputSchema, McpResolveInputSchema, McpTokenCreateInputSchema, McpTokenRevokeInputSchema, McpServerCreateInputSchema, McpServerDeleteInputSchema, McpServerImportInputSchema, McpServerRequestInputSchema, McpServerTestInputSchema, McpServerUpdateInputSchema, SetChatMcpSelectionsInputSchema } from '@tm8/contract';
import { SkillCreateInputSchema, SkillEditInputSchema, SkillEquipInputSchema } from '../skills/mutations.js';
import { SkillScanInputSchema } from '../skills/handlers.js';
/**
 * Operation → zod input schema bindings.
 *
 * The contract already owns every shape (`packages/contract/src/schemas.ts`,
 * compile-bound `z.ZodType<T>` with `.strict()` DTOs). This file only says
 * WHICH schema guards WHICH operation's request body, so validation is one
 * table rather than a hand-written check per handler.
 *
 * Where validation sits in the pipeline, and why: it runs AFTER the handler
 * registry lookup, not before. An operation nobody has implemented must
 * answer `501 not_implemented` (DEV-13) — validating its input first would
 * make an unbuilt op answer `400 invalid_input`, which is a lie about why the
 * request failed, and would break the reserved-op honesty rule outright (a
 * reserved row must be 501 whatever it is sent, never 400).
 *
 * This table binds request BODIES only. A read that takes its input from the
 * query string binds nothing here and is not a gap: `search.query`
 * (`GET /v2/search`) has no body, and its handler parses the URL against the
 * contract's `SearchQuerySchema`.
 *
 * Only 1:1 bindings are listed — an operation whose input schema is not
 * unambiguously named in the contract is left OUT rather than guessed at, and
 * is enumerated in `UNBOUND_COMMAND_OPERATIONS` below. W2 must either bind it
 * or declare it body-less; an omission here is a to-do, not a decision.
 */
import {
  PersonalStyleCreateInputSchema,
  PersonalStyleDeleteInputSchema,
  PersonalStyleUpdateInputSchema,
  SpaceStyleDefaultSetInputSchema,
  StylePrefsSetInputSchema,
  StylePullInputSchema,
  StylePushInputSchema,
  StyleRemoveInputSchema,
  StylesResolveInputSchema,
  ContainersAttachInputSchema,
  ContainersBrowserEndpointInputSchema,
  ContainersComputerInputSchema,
  ContainersCreateInputSchema,
  ContainersDestroyInputSchema,
  ContainersExposeInputSchema,
  ContainersForkInputSchema,
  ContainersLifecycleInputSchema,
  ContainersPolicySetInputSchema,
  ContainersPoolsSetInputSchema,
  ContainersRunInputSchema,
  ContainersSnapshotInputSchema,
  ContainersTerminalStartInputSchema,
  ContainersUnexposeInputSchema,
  ContainersUpdateInputSchema,
  AddMessageAttachmentsInputSchema,
  ArtifactsCreateInputSchema,
  ArtifactsPreviewStartInputSchema,
  ArtifactsPublishInputSchema,
  ArtifactsRestoreInputSchema,
  FormsCreateInputSchema,
  FormsQuestionsAddInputSchema,
  FormsQuestionsMoveInputSchema,
  FormsQuestionsRemoveInputSchema,
  FormsQuestionsUpdateInputSchema,
  FormsResponsesDiscardInputSchema,
  FormsResponsesRedeliverInputSchema,
  FormsResponsesSaveInputSchema,
  FormsResponsesSubmitInputSchema,
  FormsTransitionInputSchema,
  FormsUpdateInputSchema,
  AuthClaimInputSchema,
  AuthInviteSignupInputSchema,
  AuthLoginInputSchema,
  AuthSpaceEnterInputSchema,
  SpacePasswordLockInputSchema,
  SpacePasswordResetInputSchema,
  SpacePasswordSetRequiredInputSchema,
  AuthLogoutInputSchema,
  AuthPasswordChangeInputSchema,
  AuthSignupInputSchema,
  CollectionAddItemInputSchema,
  CollectionQuerySchema,
  CredentialsDeleteInputSchema,
  CredentialsLoginSessionFinishInputSchema,
  CredentialsServiceKeyDeleteInputSchema,
  CredentialsServiceKeyPutInputSchema,
  CredentialsSpaceAddMineInputSchema,
  CredentialsSpaceCommandInputSchema,
  CredentialsSpaceDefaultConsentInputSchema,
  CredentialsSpaceSetVisibilityInputSchema,
  CredentialsSpaceShareInputSchema,
  CredentialsSpaceCreateInputSchema,
  CredentialsSpacePolicySetInputSchema,
  CredentialsSpaceRekeyInputSchema,
  CredentialsSpaceRenameInputSchema,
  NodeCredentialsPolicySetInputSchema,
  PathGrantCreateInputSchema,
  PathGrantRevokeInputSchema,
  CredentialsLoginSessionStartInputSchema,
  CreateAttentionRequestInputSchema,
  CorrectProjectAssociationInputSchema,
  CompleteTaskInputSchema,
  DeleteMessageInputSchema,
  CreateEdgeInputSchema,
  CreateEntityInputSchema,
  CreateVoiceTokenInputSchema,
  CreateSpaceInputSchema,
  EntityIdSchema,
  EntityKindCreateInputSchema,
  EntityKindUpdateInputSchema,
  ExecutionPromptInputSchema,
  ExecutionResumeInputSchema,
  ExecutionDispatchInputSchema,
  ExecutionSpawnInputSchema,
  LaunchSuggestInputSchema,
  SetChatDefaultsInputSchema,
  SpacesLeaveInputSchema,
  SpacesMembersRemoveInputSchema,
  AccountsDisableInputSchema,
  SpaceLinksAddInputSchema,
  SpaceLinksMutationInputSchema,
  SpaceLinksSetSpawnInputSchema,
  SpaceLinksInboundMutationInputSchema,
  SpaceLinksInboundGrantInputSchema,
  SpaceLinksInvokeInputSchema,
  SpaceLinksLoginInputSchema,
  CrossSpaceRefAddInputSchema,
  CrossSpaceRefRemoveInputSchema,
  ServersAddInputSchema,
  ServersAdoptInputSchema,
  ServersMutationInputSchema,
  ExecutionGitCheckpointInputSchema,
  ExecutionGitRollbackInputSchema,
  ExecutionGitCommitInputSchema,
  ExecutionGitMergeInputSchema,
  ExecutionGitCherryPickInputSchema,
  ExecutionGitBranchInputSchema,
  ExecutionGitStageInputSchema,
  ExecutionGitStashInputSchema,
  ExecutionSessionsShareInputSchema,
  ExecutionTerminalStartInputSchema,
  ExecutionStreamsAttachInputSchema,
  ExecutionTerminateInputSchema,
  ExecutionCompleteInputSchema,
  ReleaseInputSchema,
  FileUploadAbortInputSchema,
  FileUploadCompleteInputSchema,
  FileUploadInitInputSchema,
  GateTaskInputSchema,
  TickCriteriaInputSchema,
  SetEntityHeaderInputSchema,
  ClearEntityHeaderInputSchema,
  GrantPointsInputSchema,
  GraphQuerySchema,
  IdentityProfileUpdateInputSchema,
  InboxMarkReadInputSchema,
  LinkCommitInputSchema,
  LinkPrInputSchema,
  MoveEntityInputSchema,
  PatchEdgeInputSchema,
  PatchEntityInputSchema,
  PatchMessageInputSchema,
  PlacementInputSchema,
  PostMessageInputSchema,
  ProjectCreateInputSchema,
  ProjectFileAttachInputSchema,
  ProjectFolderUploadAbortInputSchema,
  ProjectFolderUploadCompleteInputSchema,
  ProjectFolderUploadInitInputSchema,
  ProjectLinkInputSchema,
  SpaceProjectCreateInputSchema,
  ProjectCloneInputSchema,
  GateFolderCreateInputSchema,
  ProjectUpdateInputSchema,
  PullInputSchema,
  ReactionInputSchema,
  RemoveMessageAttachmentsInputSchema,
  SavedViewInputSchema,
  SendHandoffInputSchema,
  SetChatModelInputSchema, SetChatCredentialsInputSchema, InterruptChatInputSchema,
  StartChatInputSchema,
  ResolveEntityAttentionInputSchema,
  RaiseAttentionSignalInputSchema,
  ClearAttentionSignalInputSchema,
  MarkAttentionSeenInputSchema,
  UnresolveAttentionBatchInputSchema,
  WithdrawAttentionRequestInputSchema,
  ServerConnectionCreateInputSchema,
  ServerConnectionDeleteInputSchema,
  TalkRecordingInputSchema,
  TaskAxisInputSchema,
  TaskWorkflowInputSchema,
  WorkflowInputSchema,
  TrackingPrMergeInputSchema,
  TrackingRefreshInputSchema,
  InviteRoleSchema,
  ResolveInviteInputSchema,
  UpdateMemberRoleInputSchema,
  UpdateSpaceInputSchema,
  UpdateAttentionRequestInputSchema,
  WithdrawHandoffInputSchema,
  WorkInputSchema,
  type OperationName,
} from '@tm8/contract';
import { z, type ZodTypeAny } from 'zod';

const RequiredCommandContextSchema = z.object({
  actorId: EntityIdSchema.optional(),
  clientMutationId: z.string().min(1),
}).strict();

const InviteCreateInputSchema = z.object({
  actorId: EntityIdSchema.optional(),
  clientMutationId: z.string().min(1),
  // 114 R4: an invite may confer admin or member, never owner. Bound here so a
  // wrong word is a 400 naming the vocabulary rather than a SQL 22023.
  role: InviteRoleSchema.optional(),
  maxUses: z.number().int().positive().optional(),
  expiresAt: z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'expiresAt must be an ISO timestamp',
  }).nullable().optional(),
  // Bridges B3 (417, D60): pin the invite to one participant of a bridge;
  // redeeming it links the joiner. One use only.
  bridgeParticipant: BridgeInviteParticipantSchema.optional(),
}).strict();

const InviteRedeemInputSchema = z.object({
  actorId: EntityIdSchema.optional(),
  clientMutationId: z.string().min(1),
  code: z.string().min(1),
  spacePassword: z.string().min(8).max(1024).optional(),
}).strict();

const UndoCommandInputSchema = z.object({
  token: z.string().min(8).max(200),
  actorId: EntityIdSchema.optional(),
  clientMutationId: z.string().min(1).optional(),
}).strict();

export const INPUT_SCHEMAS: Partial<Record<OperationName, ZodTypeAny>> = {
  // Workspace remote bridge (Spec C): the window validates `args` itself.
  'workspace.command': WorkspaceCommandInputSchema,
  'workspace.drafts.patch': WorkspaceDraftPatchInputSchema,
  // §5.7–§5.11: names and colours are checked by the handler, for the reason.
  'workspace.create': WorkspaceCreateInputSchema,
  'workspace.update': WorkspaceUpdateInputSchema,
  'workspace.reorder': WorkspaceReorderInputSchema,
  'workspace.switch': WorkspaceSwitchInputSchema,
  'workspace.prompts.resolve': WorkspacePromptsResolveInputSchema,
  'tools.create': ToolCreateInputSchema,
  'tools.update': ToolUpdateInputSchema,
  'tools.config.set': ToolConfigSetInputSchema,
  'tools.config.unset': ToolConfigUnsetInputSchema,
  'tools.secrets.bind': ToolSecretBindInputSchema,
  'tools.secrets.unbind': ToolSecretUnbindInputSchema,
  'tools.run': ToolRunInputSchema,
  'labels.create': LabelCreateInputSchema,
  'labels.update': LabelUpdateInputSchema,
  'labels.archive': LabelArchiveInputSchema,
  'crafts.approvals.record': RecordCraftApprovalInputSchema,
  'loops.create': LoopCreateInputSchema,
  'loops.update': LoopUpdateInputSchema,
  'loops.enable': LoopEnableInputSchema,
  'loops.disable': LoopDisableInputSchema,
  'loops.pause': LoopPauseInputSchema,
  'loops.resume': LoopResumeInputSchema,
  'loops.runNow': LoopRunNowInputSchema,
  'loops.runs.stop': LoopRunStopInputSchema,
  'loops.schedule.preview': LoopSchedulePreviewInputSchema,
  // Bridges B0a (395): every bridges.* command, as its handler parses it.
  'bridges.create': BridgeCreateInputSchema,
  'bridges.update': BridgeUpdateInputSchema,
  'bridges.retarget': BridgeRetargetInputSchema,
  'bridges.pause': BridgeStateInputSchema,
  'bridges.resume': BridgeStateInputSchema,
  'bridges.remove': BridgeStateInputSchema,
  'bridges.handles.claim': BridgeHandleClaimInputSchema,
  'bridges.listen': BridgeListenInputSchema,
  'bridges.connections.begin': BridgeConnectionBeginInputSchema,
  'bridges.connections.offer': BridgeConnectionOfferInputSchema,
  'bridges.connections.withdraw': BridgeConnectionWithdrawInputSchema,
  'bridges.connections.remove': BridgeConnectionRemoveInputSchema,
  'bridges.conversations.create': BridgeConversationCreateInputSchema,
  'bridges.groups.fork': BridgeGroupForkInputSchema,
  'bridges.handover.offer': BridgeHandoverOfferInputSchema,
  'bridges.handover.accept': BridgeHandoverSettleInputSchema,
  'bridges.handover.decline': BridgeHandoverSettleInputSchema,
  'bridges.handover.withdraw': BridgeHandoverSettleInputSchema,
  'bridges.work.start': BridgeWorkStartInputSchema,
  'bridges.asks.open': BridgeAskOpenInputSchema,
  'bridges.asks.consume': BridgeAskConsumeInputSchema,
  'bridges.postApprovals.open': BridgePostApprovalOpenInputSchema,
  'bridges.postApprovals.consume': BridgePostApprovalConsumeInputSchema,
  'bridges.postApprovals.policy.set': BridgePostApprovalPolicySetInputSchema,
  'bridges.memories.proposals.resolve': BridgeMemoryProposalResolveInputSchema,
  // B3 (417): the caller's own links.
  'bridges.links.begin': BridgeLinkBeginInputSchema,
  'bridges.links.revoke': BridgeLinkRevokeInputSchema,
  'bridges.participants.update': BridgeParticipantUpdateInputSchema, // 420 (Bridges P)
  'workspace.crafts.command': CraftWorkspaceCommandInputSchema,
  'mcp.servers.create': McpServerCreateInputSchema,
  'mcp.servers.update': McpServerUpdateInputSchema,
  'mcp.servers.delete': McpServerDeleteInputSchema,
  'mcp.servers.import': McpServerImportInputSchema,
  'mcp.servers.request': McpServerRequestInputSchema,
  'mcp.servers.test': McpServerTestInputSchema,
  'mcp.resolve': McpResolveInputSchema,
  'mcp.credentials.create': McpCredentialCreateInputSchema,
  'mcp.credentials.rotate': McpCredentialRotateInputSchema,
  'mcp.credentials.revoke': McpCredentialCommandInputSchema,
  'mcp.credentials.share': McpCredentialShareInputSchema,
  'mcp.credentials.unshare': McpCredentialCommandInputSchema,
  'mcp.credentials.revokeAll': McpCredentialRevokeAllInputSchema,
  'mcp.oauth.begin': McpOAuthBeginInputSchema,
  'mcp.oauth.callback': McpOAuthCallbackInputSchema,
  'mcp.proxy.request': McpProxyRequestInputSchema,
  'mcp.tokens.create': McpTokenCreateInputSchema,
  'mcp.tokens.revoke': McpTokenRevokeInputSchema,

  // identity (v2 Stage 0). The DTO deliberately has no actorId — strictness
  // refuses an actor on the wire rather than ignoring it.
  'identity.profile.update': IdentityProfileUpdateInputSchema,
  // Styles (284, styles spec §4.1).
  'styles.personal.create': PersonalStyleCreateInputSchema,
  'styles.personal.update': PersonalStyleUpdateInputSchema,
  'styles.personal.delete': PersonalStyleDeleteInputSchema,
  'styles.push': StylePushInputSchema,
  'styles.pull': StylePullInputSchema,
  'styles.remove': StyleRemoveInputSchema,
  'styles.resolve': StylesResolveInputSchema,
  'identity.stylePrefs.set': StylePrefsSetInputSchema,
  'spaces.styleDefault.set': SpaceStyleDefaultSetInputSchema,

  // auth (v2 Stage 1). No actorId and no clientMutationId on any of these —
  // authentication has no authoring persona and no idempotency ledger entry.
  'auth.signup': AuthSignupInputSchema,
  'auth.login': AuthLoginInputSchema,
  'auth.space.enter': AuthSpaceEnterInputSchema,
  'spaces.spacePassword.setRequired': SpacePasswordSetRequiredInputSchema,
  'spaces.members.spacePassword.reset': SpacePasswordResetInputSchema,
  'spaces.members.spacePassword.lock': SpacePasswordLockInputSchema,
  'auth.logout': AuthLogoutInputSchema,
  // auth.claim.status takes no input; the catalog marks it a read.
  'auth.claim': AuthClaimInputSchema,
  // auth.claim.reissue takes no request payload; the handler admits only the
  // loopback auto-owner and reads nothing from the body.
  'auth.password.change': AuthPasswordChangeInputSchema,
  // Claim-free, so strictness is the only control on this body: the schema has
  // exactly one member and `.strict()`, which turns a stray actorId into a 400
  // instead of a field nobody is in a position to check.
  'auth.invite.resolve': ResolveInviteInputSchema,
  // Claim-free like resolve; `.strict()` is again the only control, refusing a
  // stray actorId/clientMutationId this handler has no identity to check.
  'auth.invite.signup': AuthInviteSignupInputSchema,

  // credentials (Tier B). All three command bodies are BOUND rather than
  // enumerated as unbound gaps, because strictness here is a security control
  // and not only a validation nicety: none of these DTOs declares `actorId`, so
  // an acting-as claim on the wire is a 400 instead of a field the server has
  // to remember to ignore (finding D2). `credentials.status` is a read and
  // carries no body.
  'credentials.delete': CredentialsDeleteInputSchema,
  'credentials.loginSessions.start': CredentialsLoginSessionStartInputSchema,
  'credentials.loginSessions.finish': CredentialsLoginSessionFinishInputSchema,
  // The key is the put body's one field; the provider rides the path.
  'credentials.serviceKeys.put': CredentialsServiceKeyPutInputSchema,
  'credentials.serviceKeys.delete': CredentialsServiceKeyDeleteInputSchema,
  'credentials.space.create': CredentialsSpaceCreateInputSchema,
  'credentials.space.rekey': CredentialsSpaceRekeyInputSchema,
  'credentials.space.setDefault': CredentialsSpaceCommandInputSchema,
  'credentials.space.rename': CredentialsSpaceRenameInputSchema,
  'credentials.space.delete': CredentialsSpaceCommandInputSchema,
  'credentials.space.setVisibility': CredentialsSpaceSetVisibilityInputSchema,
  'credentials.space.share': CredentialsSpaceShareInputSchema,
  'credentials.space.unshare': CredentialsSpaceCommandInputSchema,
  'credentials.space.spaceDefaultConsent': CredentialsSpaceDefaultConsentInputSchema,
  'credentials.space.addMine': CredentialsSpaceAddMineInputSchema,
  'credentials.space.claim': CredentialsSpaceCommandInputSchema,
  'credentials.space.myDefault.set': CredentialsSpaceCommandInputSchema,
  'credentials.space.myDefault.clear': CredentialsSpaceCommandInputSchema,
  'credentials.space.policy.set': CredentialsSpacePolicySetInputSchema,
  'node.credentials.policy.set': NodeCredentialsPolicySetInputSchema,
  'node.comeBack.set': ComeBackSetInputSchema,
  'talk.recording.set': TalkRecordingInputSchema,
  'node.pathGrants.create': PathGrantCreateInputSchema,
  'node.pathGrants.revoke': PathGrantRevokeInputSchema,

  // node-local named Server routes
  'serverConnections.create': ServerConnectionCreateInputSchema,
  'serverConnections.delete': ServerConnectionDeleteInputSchema,

  // spaces
  'spaces.create': CreateSpaceInputSchema,
  'spaces.update': UpdateSpaceInputSchema,
  'spaces.taskAxes.create': TaskAxisInputSchema,
  'spaces.taskAxes.update': TaskAxisInputSchema,
  'spaces.taskAxes.delete': RequiredCommandContextSchema,
  'spaces.taskWorkflows.upsert': TaskWorkflowInputSchema,
  'spaces.taskWorkflows.delete': RequiredCommandContextSchema,
  'spaces.workflows.upsert': WorkflowInputSchema,
  'spaces.workflows.delete': RequiredCommandContextSchema,
  'spaces.members.updateRole': UpdateMemberRoleInputSchema,
  // G6 (232): human-only, no actor — the body is the mutation id alone.
  'spaces.members.remove': SpacesMembersRemoveInputSchema,
  'spaces.leave': SpacesLeaveInputSchema,
  'accounts.disable': AccountsDisableInputSchema,
  // W6 (250/251): human-only in SQL; the body never carries a secret.
  'spaceLinks.add': SpaceLinksAddInputSchema,
  'spaceLinks.login': SpaceLinksLoginInputSchema,
  'spaceLinks.relogin': SpaceLinksLoginInputSchema,
  'spaceLinks.logout': SpaceLinksMutationInputSchema,
  'spaceLinks.remove': SpaceLinksMutationInputSchema,
  'spaceLinks.setSpawn': SpaceLinksSetSpawnInputSchema,
  // 278 (D2): the target side's two writes, human-only in SQL.
  'spaceLinks.inbound.revoke': SpaceLinksInboundMutationInputSchema,
  'spaceLinks.inbound.restore': SpaceLinksInboundMutationInputSchema,
  'spaceLinks.inbound.grant': SpaceLinksInboundGrantInputSchema,
  // W7: the envelope only; the inner op's own schema runs inside invoke.
  'spaceLinks.invoke': SpaceLinksInvokeInputSchema,
  // L3 (279): the link and the target; the referencing entity is the path's :id.
  'entities.refs.add': CrossSpaceRefAddInputSchema,
  'entities.refs.remove': CrossSpaceRefRemoveInputSchema,
  // L5 (280): the request envelope; the op's own body is validated against
  // the op's own schema inside the handler, at create and again at approve.
  // W8 (261): add/adopt/remove human-only in SQL; no body carries a secret.
  'servers.add': ServersAddInputSchema,
  'servers.adopt': ServersAdoptInputSchema,
  'servers.remove': ServersMutationInputSchema,
  'servers.probe': ServersMutationInputSchema,
  'spaces.invites.create': InviteCreateInputSchema,
  'spaces.invites.revoke': RequiredCommandContextSchema,
  'spaces.invites.redeem': InviteRedeemInputSchema,

  // entities — uniform operations
  'entities.create': CreateEntityInputSchema,
  // Body is the bare command envelope — the voice channel is named by the path
  // param, so there is nothing else to send. Bound anyway rather than left
  // unbound, so an unexpected field is refused instead of ignored.
  'voice.token.create': CreateVoiceTokenInputSchema,
  'entities.patch': PatchEntityInputSchema,
  'entities.header.set': SetEntityHeaderInputSchema,
  'entities.header.clear': ClearEntityHeaderInputSchema,
  'attentionRequests.create': CreateAttentionRequestInputSchema,
  'attentionRequests.update': UpdateAttentionRequestInputSchema,
  'attentionRequests.resolveEntity': ResolveEntityAttentionInputSchema,
  'attentionSignals.raise': RaiseAttentionSignalInputSchema,
  'attentionSignals.clear': ClearAttentionSignalInputSchema,
  'attentionRequests.markSeen': MarkAttentionSeenInputSchema,
  'attentionRequests.unresolve': UnresolveAttentionBatchInputSchema,
  'attentionRequests.withdraw': WithdrawAttentionRequestInputSchema,
  'entities.move': MoveEntityInputSchema,
  // The catalog names no 1:1 DTO for delete/restore (matrices §3 rows 24–25):
  // they are path-addressed commands carrying only a command context, bound the
  // same way as every other such row (`edges.delete`, `savedViews.delete`, …)
  // rather than given an invented lifecycle DTO.
  'entities.delete': RequiredCommandContextSchema,
  'entities.restore': RequiredCommandContextSchema,
  'entities.react': ReactionInputSchema,
  'entities.points.add': GrantPointsInputSchema,

  // entities — closed kind-command namespace
  'entities.commands.complete': CompleteTaskInputSchema,
  'entities.commands.work': WorkInputSchema,
  'entities.commands.release': ReleaseInputSchema,
  'entities.commands.pull': PullInputSchema,
  'entities.commands.linkPr': LinkPrInputSchema,
  'entities.commands.linkCommit': LinkCommitInputSchema,
  'entities.commands.gate': GateTaskInputSchema,
  'entities.commands.tick': TickCriteriaInputSchema,
  'tracking.refresh': TrackingRefreshInputSchema,
  'tracking.pr.merge': TrackingPrMergeInputSchema,

  // edges + messages
  'edges.create': CreateEdgeInputSchema,
  'edges.patch': PatchEdgeInputSchema,
  'edges.delete': RequiredCommandContextSchema,
  'messages.post': PostMessageInputSchema,
  'messages.edit': PatchMessageInputSchema,
  // G04's service reads `ctx.body as <DTO>` rather than parsing it, so these
  // bindings are the ONLY thing standing between an arbitrary JSON body and a
  // handler that assumes the contract shape. Each names the contract schema
  // 1:1; none is invented.
  'messages.delete': DeleteMessageInputSchema,
  'messages.attachments.add': AddMessageAttachmentsInputSchema,
  'messages.attachments.remove': RemoveMessageAttachmentsInputSchema,
  'handoffs.send': SendHandoffInputSchema,
  'handoffs.withdraw': WithdrawHandoffInputSchema,
  'chat.start': StartChatInputSchema,
  'chat.setModel': SetChatModelInputSchema,
  'chat.setCredentials': SetChatCredentialsInputSchema,
  'chat.interrupt': InterruptChatInputSchema,
  'chat.setMcpSelections': SetChatMcpSelectionsInputSchema,

  // collections / graph / placements
  'collections.query': CollectionQuerySchema,
  'collections.addItem': CollectionAddItemInputSchema,
  // The removed member travels in the path (:id/:entityId); the body carries
  // only the command envelope.
  'collections.removeItem': RequiredCommandContextSchema,
  'graph.query': GraphQuerySchema,
  'placements.apply': PlacementInputSchema,
  'commands.undo': UndoCommandInputSchema,

  // projects (AM-2 §1)
  'projects.create': ProjectCreateInputSchema,
  'skills.create': SkillCreateInputSchema,
  'skills.edit': SkillEditInputSchema,
  'skills.equip': SkillEquipInputSchema,
  'skills.unequip': SkillEquipInputSchema,
  'skills.scan': SkillScanInputSchema,
  // Jev's launch-sheet advice (design 01a0cb80 §5.1): validated for real from day one.
  'launch.suggest': LaunchSuggestInputSchema,
  // Per-kind chat defaults (entity-chat §3.4): a PATCH over kinds.
  'spaces.chatDefaults.set': SetChatDefaultsInputSchema,
  'projects.update': ProjectUpdateInputSchema,
  'projects.link': ProjectLinkInputSchema,
  'spaces.projects.create': SpaceProjectCreateInputSchema,
  'spaces.projects.clone': ProjectCloneInputSchema,
  'gate.folders.create': GateFolderCreateInputSchema,
  'projects.unlink': RequiredCommandContextSchema,
  'projects.associations.correct': CorrectProjectAssociationInputSchema,
  'projects.files.attach': ProjectFileAttachInputSchema,
  'projects.folderUploads.init': ProjectFolderUploadInitInputSchema,
  'projects.folderUploads.complete': ProjectFolderUploadCompleteInputSchema,
  'projects.folderUploads.abort': ProjectFolderUploadAbortInputSchema,

  // artifacts (TM8-ARTIFACTS-DESIGN §8.1). Reads (revisions.list, export) are
  // path-addressed GETs and carry no body to bind.
  'artifacts.create': ArtifactsCreateInputSchema,
  'artifacts.publish': ArtifactsPublishInputSchema,
  'artifacts.preview.start': ArtifactsPreviewStartInputSchema,
  'artifacts.restore': ArtifactsRestoreInputSchema,

  // forms (FORMS-DESIGN §6). The three reads are path/query addressed.
  'forms.create': FormsCreateInputSchema,
  'forms.update': FormsUpdateInputSchema,
  'forms.questions.add': FormsQuestionsAddInputSchema,
  'forms.questions.update': FormsQuestionsUpdateInputSchema,
  'forms.questions.remove': FormsQuestionsRemoveInputSchema,
  'forms.questions.move': FormsQuestionsMoveInputSchema,
  'forms.transition': FormsTransitionInputSchema,
  'forms.responses.save': FormsResponsesSaveInputSchema,
  'forms.responses.submit': FormsResponsesSubmitInputSchema,
  'forms.responses.discard': FormsResponsesDiscardInputSchema,
  'forms.responses.redeliver': FormsResponsesRedeliverInputSchema,

  // files (AM-2 §2)
  'files.uploadInit': FileUploadInitInputSchema,
  'files.uploadComplete': FileUploadCompleteInputSchema,
  'files.uploadAbort': FileUploadAbortInputSchema,

  // inbox / read marks
  'inbox.markRead': InboxMarkReadInputSchema,
  'readMarks.upsert': RequiredCommandContextSchema,
  'entities.markSeen': RequiredCommandContextSchema,

  // saved views
  'savedViews.create': SavedViewInputSchema,
  'savedViews.update': SavedViewInputSchema,
  'savedViews.delete': RequiredCommandContextSchema,

  // execution (R16)
  'execution.spawn': ExecutionSpawnInputSchema,
  'execution.terminal.start': ExecutionTerminalStartInputSchema,
  'execution.dispatch': ExecutionDispatchInputSchema,
  'execution.prompt': ExecutionPromptInputSchema,
  'execution.terminate': ExecutionTerminateInputSchema,
  'execution.complete': ExecutionCompleteInputSchema,
  'execution.streams.attach': ExecutionStreamsAttachInputSchema,
  'execution.sessions.share': ExecutionSessionsShareInputSchema,
  'execution.resume': ExecutionResumeInputSchema,

  // session git rail (Git UI wave)
  'execution.gitCheckpoint': ExecutionGitCheckpointInputSchema,
  'execution.gitRollback': ExecutionGitRollbackInputSchema,
  'execution.gitCommit': ExecutionGitCommitInputSchema,
  'execution.gitMerge': ExecutionGitMergeInputSchema,
  'execution.gitCherryPick': ExecutionGitCherryPickInputSchema,
  'execution.gitBranch': ExecutionGitBranchInputSchema,
  'execution.gitStage': ExecutionGitStageInputSchema,
  'execution.gitStash': ExecutionGitStashInputSchema,

  // custom entity kinds (T-L4)
  'entityKinds.create': EntityKindCreateInputSchema,
  'entityKinds.update': EntityKindUpdateInputSchema,

  // containers (TM8-CONTAINERS-DESIGN §4.2)
  //
  // BOUND EVEN WHERE THE OPERATION IS NOT BUILT YET, and that ordering is the
  // point. Validation runs AFTER the registry lookup (see the header), so an
  // unbuilt op still answers 501 rather than 400 — but the moment its runtime
  // lands, the shape is already enforced. Binding late is how `execution.resume`
  // shipped with no server-side validation at all.
  'containers.create': ContainersCreateInputSchema,
  // The four share one shape; `destroy` adds force/keepSnapshot.
  'containers.start': ContainersLifecycleInputSchema,
  'containers.stop': ContainersLifecycleInputSchema,
  'containers.pause': ContainersLifecycleInputSchema,
  'containers.resume': ContainersLifecycleInputSchema,
  'containers.destroy': ContainersDestroyInputSchema,
  'containers.update': ContainersUpdateInputSchema,
  'containers.policy.set': ContainersPolicySetInputSchema,
  'containers.run': ContainersRunInputSchema,
  'containers.terminal.start': ContainersTerminalStartInputSchema,
  'containers.attach': ContainersAttachInputSchema,
  'containers.computer': ContainersComputerInputSchema,
  'containers.browser.endpoint': ContainersBrowserEndpointInputSchema,
  'containers.expose': ContainersExposeInputSchema,
  'containers.unexpose': ContainersUnexposeInputSchema,
  'containers.snapshot': ContainersSnapshotInputSchema,
  'containers.fork': ContainersForkInputSchema,
  'containers.pools.set': ContainersPoolsSetInputSchema,
};

/**
 * Command operations with NO binding above. Each is either genuinely
 * body-less (a path-addressed command carrying at most a `CommandContext`) or
 * needs a shape the contract does not name 1:1. W2 must resolve every entry:
 * bind a schema, or bind `CommandContextSchema` and delete the line.
 *
 * Listed explicitly rather than derived, so the gap is visible in review
 * instead of hiding as an absence.
 *
 * NOT empty, and the emptiness was a LIE. This read `[]` — asserting "nothing is
 * unbound" — while nine command operations had no binding at all, because the
 * only test over it pinned a hardcoded COUNT of INPUT_SCHEMAS rather than
 * deriving the unbound set from the catalog. `execution.resume` then shipped
 * with no server-side validation and nothing went red: the contract declared
 * `clientMutationId` required, the server never enforced it, and every resume
 * skipped ledger idempotency silently.
 *
 * The nine below are PRE-EXISTING gaps, enumerated here rather than fixed —
 * each needs its own DTO decision. What changed is that they are now visible,
 * and the guard test derives this set from `OPERATIONS` instead of trusting a
 * count, so the next command operation that forgets a schema fails loudly.
 */
export const UNBOUND_COMMAND_OPERATIONS: readonly OperationName[] = [
  'spaces.menu.update',
  'spaces.defaultChannel.set',
  'interactionProfiles.propose',
  'interactionProfiles.updateDraft',
  'interactionProfiles.validate',
  'interactionProfiles.activate',
  'interactionProfiles.retire',
  'teamMembers.interactionProfile.setDefault',
  'spaces.interactionProfile.setDefault',
  // 141: GENUINELY body-less (the first clause above), not a gap. reissue takes
  // no input — the loopback auto-owner gate and the node's unclaimed state are
  // the whole of its authorization — and it is auth.*, which refuses
  // actorId/clientMutationId, so there is no CommandContext to bind either. A
  // strict empty schema would only break the no-body POST the CLI sends.
  'auth.claim.reissue',
  // W4 (232): GENUINELY body-less for the same reason — the session is the
  // path, the caller's claims are the authorization, and auth.* has no
  // CommandContext to bind.
  'auth.sessions.revoke',
  // containers (177): the ONE container command with no zod body, and it is
  // the first clause above rather than a gap. `containers.files.put` carries a
  // TAR STREAM, not JSON — its request body is bytes, and a strict object
  // schema would refuse every legitimate upload. Its parameters travel in the
  // path and the query.
  'containers.files.put',
  // multiple workspaces (312): GENUINELY body-less, the first clause above.
  // `workspace.delete` is a DELETE whose `requestId` and `discard` travel in
  // the query (API doc §5.10); the handler checks both.
  'workspace.delete',
];
