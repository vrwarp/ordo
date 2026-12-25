import { API_PREFIX } from '@ordo/protocol';
import {
  BenchPageLink,
  downloadOperatorLog,
  HealthTable,
  IsolationPanel,
  OperatorLog,
} from '../live/DiagnosticsPanel.tsx';
import { ImportParsePanel } from './ImportParsePanel.tsx';

export function DiagnosticsPage() {
  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>Diagnostics</h2>
      <HealthTable />
      <h4>Windows and workers</h4>
      <IsolationPanel />
      <ImportParsePanel />
      <BenchPageLink />
      <h4>Operator log</h4>
      <OperatorLog limit={200} />
      <div className="row">
        <a className="btn primary" href={`${API_PREFIX}/diagnostics/export`} download>
          Download hub diagnostics (zip)
        </a>
        <button type="button" onClick={downloadOperatorLog}>
          Download operator log
        </button>
      </div>
      <span className="muted small">The files contain no PINs, tokens or cookies.</span>
    </div>
  );
}
