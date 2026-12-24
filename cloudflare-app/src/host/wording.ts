import { native } from './bridge'

/** The browser depends on a live page. The app can keep playing while the screen sleeps. */
export const wording = native ? {
  reminderTitle: 'Before you start',
  reminder: 'Check your volume. If headphones disconnect, audio may play on the speaker. You can lock your screen. Don’t swipe the app away or your session will end.',
  screenHint: 'You can lock your screen. Your session keeps playing.',
} : {
  reminderTitle: 'Keep the app open',
  reminder: 'Keep your screen unlocked and leave this app open. Locking the screen or switching apps or tabs may interrupt your session.',
  screenHint: 'Keep your screen unlocked and the app open.',
}
