/**
 * The English strings of signing in with an account and of the account window (design/34 §3), for both apps and every
 * layout: a phone shows these pages too. Loaded with the pages that use them (src/i18n/accountStrings.ts).
 */
export const enAccounts = {
  // ---- the sign-in page ----
  'acc.signInTo': 'Sign in to {app}',
  'acc.signInAgain': 'Sign in again',
  'acc.google': 'Continue with Google',
  'acc.googleOther': 'Use a different Google account',
  'acc.invitedNow': 'I was just invited: try again',
  'acc.tryAgain': 'Try again',
  'acc.keep': 'Keep me signed in on this {device}',
  'acc.keepHint': 'For 90 days. Only on a {device} of your own: whoever opens it next is signed in as you.',
  'acc.keepOffHint': 'You stay signed in here for 12 hours. Sign out when you leave a shared device.',
  'acc.device.phone': 'phone',
  'acc.device.tablet': 'tablet',
  'acc.device.computer': 'computer',
  'acc.noGoogle':
    'Open the sign-in link you were given. If you don’t have one, ask whoever manages the hub to create one.',
  'acc.pin': 'Use a PIN',
  'acc.editPin': 'Use the edit PIN',
  'acc.pinHere': 'Sign in with the PIN here',
  'acc.pinElsewhere': 'The booth PIN works on the booth computer only.',
  'acc.pinPrompt': 'Enter the booth PIN or the edit PIN',
  'acc.editPinPrompt': 'Enter the edit PIN',
  'acc.back': 'Back',
  'acc.useAccount': 'Sign in with your account',
  'acc.inApp': 'Google does not sign in inside this app. Open the page in your browser.',
  'acc.copyLink': 'Copy link',
  'acc.copied': 'Copied',
  'acc.copy': 'Copy',
  'acc.homeScreen': 'Using ordo from your home screen? Sign in there; it keeps its own session.',
  'acc.connecting': 'One moment…',
  // ---- why it asks again ----
  'acc.ended90': 'You were signed in as {name}. Sign-ins last 90 days, and yours has expired.',
  'acc.ended12':
    'You were signed in as {name}. Without “Keep me signed in”, sign-ins last 12 hours, and yours has expired.',
  'acc.endedOther':
    'You were signed in as {name}. This sign-in was ended by you on another device, or by an admin of your church.',
  // ---- signing in over a page that must stay ----
  'acc.overBooth':
    'Google needs its own page, which would close the open service here. Sign in using a second window, then return to this one.',
  'acc.overDecks':
    'Google needs its own page, which would close what’s open here. Sign in using a second window, then return to this one.',
  'acc.overOpen': 'Sign in using a second window',
  'acc.overBack': 'When you return here, this page continues automatically.',
  'acc.windowDone': 'You are signed in as {name}',
  'acc.windowDonePin': 'You are signed in',
  'acc.windowBack': 'Close this window and go back to the one that was open.',
  'acc.windowStay': 'Use {app} here instead',
  // ---- the one-time link ----
  'acc.linkWorking': 'Signing you in…',
  'acc.linkReload': 'Open your sign-in link again. If it says it was already used, ask for a new one.',
  'acc.linkEnded':
    'This sign-in link was already used or has expired. It works once, for 10 minutes. Ask for a new one.',
  'acc.linkAsk': 'Sign in with the link you opened?',
  'acc.linkAskAs': 'You are signed in here as {name}. The link signs you in as the person it was made for.',
  'acc.linkAskOpen': 'The page you have open here may reload.',
  'acc.signIn': 'Sign in',
  'acc.otherApp': 'Your access is for {app}. Continue there.',
  'acc.unreachable': 'ordo cannot be reached now. Check the connection, then try again.',
  'acc.notNow': 'Not now',
  // ---- an invitation ----
  'acc.joinTitle': '{by} invites you to ordo',
  'acc.joinTitleNobody': 'You are invited to ordo',
  'acc.joinPerson': 'This adds one more Google account for {name}.',
  'acc.joinGives': 'You will be able to open:',
  'acc.joinHow':
    'Sign in with your own Google account. ordo sees your name and email address, not your email or files.',
  'acc.joinHere': 'You’re signed in here as {name}. If the invitation is for you, you don’t need it anymore.',
  'acc.joinEnded':
    'This invitation is no longer valid. If you’ve already joined, continue with Google. If not, ask for a new one.',
  'acc.joinEndedHere':
    'This invitation is no longer valid. If you’ve already joined, sign in with your account. If not, ask for a new one.',
  'acc.joinNotNeeded': 'This invitation is no longer valid. You’re already signed in, so you don’t need it.',
  'acc.joinReload': 'Open your invitation again: the link, or the QR code.',
  'acc.joinNoGoogle':
    'Nobody can join with this invitation yet: signing in with Google is not set up here. Tell whoever sent it to you.',
  'acc.joinAs': 'Join as {name}?',
  'acc.join': 'Join',
  'acc.addAs': 'Add this Google account to {name}?',
  'acc.addSame': 'You’ll see the same decks.',
  'acc.add': 'Add',
  'acc.goTo': 'Go to {app}',
  // ---- a sign-in that did not work ----
  'err.refused': 'This address is not invited yet. Ask an admin of your church to invite exactly this one:',
  'err.refusedNoAddress': 'Your address is not invited yet. Ask an admin of your church to invite it.',
  'err.invitation_ended': 'This invitation was already used, withdrawn, or expired. Ask for a new one.',
  'err.suspended': 'This person is suspended. Ask an admin of your church.',
  'err.unverified':
    'Google hasn’t verified this email address yet. Open the verification email Google sent to it, then try again.',
  'err.cancelled': 'The sign-in was stopped before it was finished.',
  'err.expired': 'The sign-in took too long, or it was started in another window. Try again.',
  'err.google_down':
    'The hub can’t reach Google right now. Try again later. The booth computer still opens with its PIN.',
  'err.google_setup': 'Google didn’t accept the hub’s settings. Tell whoever manages the hub.',
  'err.clock':
    'The hub’s clock is wrong, so it can’t verify Google’s response. Tell whoever manages the hub.',
  'err.restarting': 'ordo is restarting. Wait a moment, then try again.',
  'err.accounts_off': 'Signing in with Google is not set up here.',
  'err.failed': 'Sign-in didn’t work. Try again. If this keeps happening, tell whoever manages the hub.',
  // ---- a person without this app ----
  'acc.noAccess': '{app} is not part of your access',
  'acc.noAccessAsk': 'Ask an admin of your church if you need it.',
  'acc.noAccessAny': 'Nothing is open to you yet',
  'acc.noAccessStill': 'Not yet. Once an admin grants you access, this page continues automatically.',
  'acc.signedInAs': 'You are signed in as {name}.',
  'acc.openApp': 'Open {app}',
  'acc.signOut': 'Sign out',
  // ---- said before something of a person's is lost ----
  'acc.pinIsOther': 'Signing in with a PIN replaces your current sign-in.',
  'acc.pinCloses': 'Signing in with a PIN replaces your current sign-in, so this page will close.',
  'acc.showEnds': 'Your show ends.',
  'acc.unsavedGoes': 'Unsaved changes made by {name} here will be discarded.',
  'acc.pinAnyway': 'Use a PIN anyway',
  'acc.signOutAnyway': 'Sign out anyway',
  // ---- the account window ----
  'acc.title': 'Your account',
  'acc.name': 'Your name',
  'acc.nameHint': 'Others see it beside what you make and write.',
  'acc.change': 'Change',
  'acc.save': 'Save',
  'acc.saving': 'Saving…',
  'acc.cancel': 'Cancel',
  'acc.mayOpen': 'What you may open',
  'acc.gives.decks': 'Create your own decks and open decks others share with you.',
  'acc.gives.prepare': 'Prepare songs, media, and playlists. You can’t go live.',
  'acc.gives.run': 'Prepare songs, media, and playlists, run services, and change settings.',
  'acc.gives.admin': 'Manage people, teams, invitations, and booth computers.',
  'acc.admin': 'Admin',
  'acc.teams': 'Your teams',
  'acc.people': 'People and teams',
  'acc.devices': 'Your devices',
  'acc.devicesHint': 'Where you are signed in. End one you do not know or no longer have.',
  'acc.here': 'This device',
  'acc.deviceLine': '{app} · last used {when}',
  'acc.deviceUntil': '{app} · signed in until {when}',
  'acc.end': 'End',
  'acc.endLabel': 'Sign out on {device}',
  'acc.endOthers': 'Sign out everywhere else',
  'acc.endOthersAsk': 'You stay signed in here only. Everywhere else you will have to sign in again.',
  'acc.endedOne': 'Signed out on {device}.',
  'acc.endedOthers': 'Signed out everywhere else.',
  'acc.loadingDevices': 'Loading…',
  'acc.offline':
    'The hub can’t be reached right now. Your devices, your name, and Sign out will appear again once it reconnects.',
  'acc.close': 'Close',
} as const;
