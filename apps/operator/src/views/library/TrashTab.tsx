import { TrashList } from '../../components/TrashList.tsx';

/** Library → Trash: what was deleted from Booth in the last 30 days (design/39 step 3). */
export function TrashTab() {
  return (
    <div className="trash-tab">
      <p className="muted">
        What is deleted stays here for 30 days. Files of services you ran are kept for a year, so those can
        still be shown.
      </p>
      <TrashList />
    </div>
  );
}
