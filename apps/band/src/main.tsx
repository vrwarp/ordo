import { Component, type ReactNode } from 'react';
import { watchInstall } from '@ordo/client/install.ts';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { countStart } from './plain.ts';
import { band } from './store.ts';
import './styles.css';
import { register } from './update.ts';

/** An error takes one drawing with it, never the page (ALL-1, TURN-7): it starts anew where one was. */
class Safe extends Component<{ children: ReactNode }, { n: number; error?: string }> {
  override state: { n: number; error?: string } = { n: 0 };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override render() {
    if (!this.state.error)
      return (
        <div key={this.state.n} style={{ height: '100%' }}>
          {this.props.children}
        </div>
      );
    return (
      <div className="page mid">
        <h2>Something went wrong here</h2>
        <p className="soft">{this.state.error}</p>
        <button
          type="button"
          className="bt go"
          onClick={() => {
            localStorage.removeItem('ordo.band.place');
            this.setState({ n: this.state.n + 1, error: undefined } as never);
          }}
        >
          Go on
        </button>
      </div>
    );
  }
}

countStart();
watchInstall();
createRoot(document.getElementById('root')!).render(
  <Safe>
    <App />
  </Safe>,
);
// For the end-to-end tests, as in Booth.
if (localStorage.getItem('ordo.test')) Object.assign(globalThis, { ordoBand: band });
void band.start();
void register();
