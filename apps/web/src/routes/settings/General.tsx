// OWN-D111: Settings, General. Each setting is edited in place. Every one of them is a field of one document, so their saves go one after the other.
import { ErrorState, LoadingState } from '../../components/index.ts';
import { EditGroup, InlineEdit, entryFailure } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { useBackupStatus, useSettingsDoc } from './queries.ts';
import { backupText, isOwner, macCopyText, sameSetting, settingGroups, settingsOperation, settingsPatch, settingsSentences } from './settings.ts';
import type { SettingField, SettingsDoc } from './settings.ts';
import { updateSettings, useThenReread } from './writes.ts';

function Setting({ field, doc, owner }: { field: SettingField; doc: SettingsDoc; owner: boolean }) {
  const thenReread = useThenReread();
  const text = field.text(doc);
  return (
    <div className="settings-row">
      <dt>{field.swatch ? <><span className="swatch settings-swatch" style={{ ['--swatch' as string]: field.swatch }} aria-hidden="true" /> </> : null}{field.label}</dt>
      <dd>
        {owner ? (
          <InlineEdit<unknown>
            name={field.id}
            label={field.label}
            testId={`settings-edit-${field.id}`}
            display={text}
            initial={field.initial}
            editor={field.editor}
            options={field.options ?? []}
            parse={field.parse}
            same={(value) => sameSetting(doc, field, value)}
            save={(value) => thenReread(updateSettings(doc, settingsPatch(doc, field, value)), 'settings', ...(field.key === 'timezone' ? ['today' as const] : []))}
            failure={(error) => entryFailure(error, { noun: 'setting', action: 'save' })}
            currentText={(current) => field.text(current as SettingsDoc)}
            pendingText={(value) => field.text({ ...doc, ...settingsPatch(doc, field, value) } as SettingsDoc)}
            preview={{ projectId: '', operations: (value) => settingsOperation(doc, settingsPatch(doc, field, value)), say: (data) => settingsSentences(data.impact) }}
            {...(field.saidAs ? { saidAs: field.saidAs } : {})}
            keepMine
          />
        ) : <span data-testid={`settings-value-${field.id}`}>{text}</span>}
        {field.hint ? <span className="muted settings-hint">{field.hint}</span> : null}
      </dd>
    </div>
  );
}

/** OWN-D133, owner only. It never holds up the settings: while it loads or when it cannot be read, only this section says so. */
function BackupSection({ timezone }: { timezone: string }) {
  const status = useBackupStatus(true);
  const text = status.data ? backupText(status.data, timezone) : { line: status.isError ? null : 'Reading the backup status.', warnings: status.isError ? ['The backup status could not be loaded.'] : [] };
  // OWN-D149: the copy on the owner's Mac, under the server's own line; nothing while the status loads or where there are no backups
  const mac = status.data ? macCopyText(status.data, timezone) : { line: null, warnings: [] };
  return (
    <section className="settings-block" aria-labelledby="settings-backups" data-testid="settings-section-backups">
      <h2 id="settings-backups">Backups</h2>
      {text.line ? <p data-testid="settings-backup-line">{text.line}</p> : null}
      {text.warnings.length > 0 ? <p className="settings-warning" data-testid="settings-backup-warning"><span aria-hidden="true">⚠ </span><strong>Warning:</strong> {text.warnings.join(' ')}</p> : null}
      {mac.line ? <p data-testid="settings-mac-copy-line">{mac.line}</p> : null}
      {mac.warnings.length > 0 ? <p className="settings-warning" data-testid="settings-mac-copy-warning"><span aria-hidden="true">⚠ </span><strong>Warning:</strong> {mac.warnings.join(' ')}</p> : null}
    </section>
  );
}

const ZONES = Intl.supportedValuesOf('timeZone');

export function GeneralSection() {
  const settings = useSettingsDoc();
  const session = useSession();
  const owner = isOwner(session.data);
  if (settings.isPending) return <LoadingState area="settings" label="Loading the settings" />;
  if (!settings.data) return <ErrorState area="settings" error={settings.error} onRetry={() => void settings.refetch()} />;
  const doc = settings.data;
  return (
    <EditGroup>
      {owner ? <p className="muted">Choose a value to change it.</p> : <p className="muted" data-testid="settings-note-readonly">Only the owner can change these settings.</p>}
      {settingGroups(doc, ZONES).map((group) => (
        <section key={group.id} className="settings-block" aria-labelledby={`settings-${group.id}`} data-testid={`settings-section-${group.id}`}>
          <h2 id={`settings-${group.id}`}>{group.title}</h2>
          {group.note ? <p className="muted">{group.note}</p> : null}
          <dl className="settings-list">{group.fields.map((field) => <Setting key={field.id} field={field} doc={doc} owner={owner} />)}</dl>
        </section>
      ))}
      {owner ? <BackupSection timezone={doc.timezone} /> : null}
      <span className="sr-only" data-testid="settings-ready" />
    </EditGroup>
  );
}
