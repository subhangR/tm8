/**
 * THE SCREENS AND DIALOGS OF THE GATE THAT ARE LOADED WHEN THEY ARE FIRST SHOWN (`kit/part.tsx`). Every one of them was in
 * the one script that stood before the first list. Their stylesheets stay there, in the order they always had.
 */
import '../styles/tokens.css';
import '../styles/canvas-extra.css';
import { LOADING, part } from '../kit/part';

/* Settings, of a person, of a Space and of a server. */
export const SettingsShell = part('The settings', () => import('../settings-space/SettingsShell').then((m) => m.SettingsShell), LOADING);
export const SpaceAdminPage = part('The settings', () => import('../settings-space/SpaceAdminPage').then((m) => m.SpaceAdminPage), LOADING);
export const NodeAdminPage = part('The settings', () => import('../settings-node/NodeAdminPage').then((m) => m.NodeAdminPage), LOADING);
export const McpSettings = part('The connectors', () => import('../mcp/McpSettings').then((m) => m.McpSettings), LOADING);
export const CredentialsSection = part('The credentials', () => import('../settings-credentials/CredentialsSection').then((m) => m.CredentialsSection), LOADING);
export const NodeCredentialsSection = part('The credentials', () => import('../settings-credentials/NodeCredentialsSection').then((m) => m.NodeCredentialsSection), LOADING);
export const SpaceCredentialsSection = part('The credentials', () => import('../settings-credentials/SpaceCredentialsSection').then((m) => m.SpaceCredentialsSection), LOADING);
export const FilesystemAccessSection = part('The folders', () => import('../settings-credentials/FilesystemAccessSection').then((m) => m.FilesystemAccessSection), LOADING);
export const CredentialsSetupDialog = part('The setup', () => import('../settings-credentials/CredentialsSetupDialog').then((m) => m.CredentialsSetupDialog));
export const SpaceLinksSection = part('The links', () => import('../settings-space-links/SpaceLinksSection').then((m) => m.SpaceLinksSection), LOADING);
export const BridgesSection = part('The bridges', () => import('../bridges/BridgesSection').then((m) => m.BridgesSection), LOADING);
export const McpTokensSection = part('The access tokens', () => import('../settings-mcp-tokens/McpTokensSection').then((m) => m.McpTokensSection), LOADING);
export const SavedLoginsSection = part('The saved logins', () => import('../saved-logins').then((m) => m.SavedLoginsSection), LOADING);
export const CustomKindsSettings = part('The kinds', () => import('./CustomKindsSettings').then((m) => m.CustomKindsSettings), LOADING);
export const ProjectBranchesSection = part('The branches', () => import('../projects').then((m) => m.ProjectBranchesSection), LOADING);
export const NewSpaceProjectDialog = part('This dialog', () => import('../projects').then((m) => m.NewSpaceProjectDialog));
export const StyleEditorHost = part('The style editor', () => import('../theme/StyleEditorHost').then((m) => m.StyleEditorHost));

/* Screens of their own. */
export const WorkspaceView = part('This page', () => import('./WorkspaceView').then((m) => m.WorkspaceView), LOADING);
export const EntityView = part('This page', () => import('./EntityView').then((m) => m.EntityView), LOADING);
export const ChannelView = part('The channel', () => import('./ChannelView').then((m) => m.ChannelView), LOADING);
export const GraphScreen = part('The graph', () => import('../graph/GraphScreen').then((m) => m.GraphScreen), LOADING);
export const HelpScreen = part('The help', () => import('../help/HelpScreen').then((m) => m.HelpScreen), LOADING);
export const PromptsOverlay = part('The prompts', () => import('../prompts/PromptsOverlay').then((m) => m.PromptsOverlay));
export const FilesExplorerScreen = part('The files', () => import('../files-explorer/FilesExplorerScreen').then((m) => m.FilesExplorerScreen), LOADING);
export const ProjectGitScreen = part('This page', () => import('../git/ProjectGitScreen').then((m) => m.ProjectGitScreen), LOADING);
export const BoardScreen = part('The board', () => import('../board').then((m) => m.BoardScreen), LOADING);
export const BoardV2Screen = part('The board', () => import('../board-v2').then((m) => m.BoardV2Screen), LOADING);
export { NewSessionScreen } from '../new-session';
export const CraftScreen = part('The craft', () => import('../craft/CraftScreen').then((m) => m.CraftScreen), LOADING);
export const CraftsHome = part('The crafts', () => import('../craft/CraftsHome').then((m) => m.CraftsHome), LOADING);
export const PhoneCraft = part('The craft', () => import('../craft/PhoneCraft').then((m) => m.PhoneCraft), LOADING);
/** The whole app on a phone. `main.tsx` loads it ahead on one. */
export const MobileShell = part('tm8', () => import('./MobileShell').then((m) => m.MobileShell));
