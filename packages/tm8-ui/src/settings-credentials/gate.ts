/** What the gate needs of the credentials before any page of them is opened. The pages are parts of their own (`views/gate-parts`). */
export { credentialSetupState, mayOfferSetupOnBoot, setupNudgeOf, shouldOfferSetup } from './setup-gate';
export { readSetupDismissed, writeSetupDismissed } from './setup-dismissal';
export { credentialsPortFromSeam, credentialsSharePortFromSeam, serviceKeysPortFromSeam } from './port';
export { spaceCredentialsPortFromSeam } from './space-port';
export { filesystemAccessPortFromSeam } from './filesystem-access-port';
