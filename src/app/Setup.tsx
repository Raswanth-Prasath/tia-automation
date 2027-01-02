import { useState } from 'react';
import { fillCountTemplate, type TemplateProblem } from '../counts/template.ts';
import { writeXlsx } from '../files/xlsx.ts';
import { blankCells, type FileResult, groupRows, locate, nodeName, periodWindow, readable, replaceCount, type Results, rowsText } from '../study/results.ts';
import { addNetworks, removeNetwork, setExisting } from '../study/networks.ts';
import type { CountFile, Study } from '../study/study.ts';
import { formatTime, slotKey } from '../study/study.ts';
import { Chip, Confirmed, Cross, download, Drop, Field, Section, Title } from './parts.tsx';
import type { Go } from './place.ts';
import { readUpload, type Upload } from './upload.ts';
import type { Edit } from './useStudy.ts';
import { Icon } from './icons.tsx';

interface Props {
  study: Study;
  results: Results;
  edit: Edit;
  say: (message: string) => void;
  go: Go;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function Setup({ study, results, edit, say, go }: Props) {
  const [openFile, setOpenFile] = useState<string | null>(null);
  const set = (change: Partial<Study>, key?: string) => edit((s) => ({ ...s, ...change }), key);

  const add = async (files: File[]) => {
    const failed: string[] = [];
    const added: Upload[] = [];
    for (const file of files) {
      try {
        added.push(await readUpload(file));
      } catch (error) {
        failed.push(`${file.name}: ${(error as Error).message}`);
      }
    }
    const counts = added.flatMap((a) => ('count' in a ? [a.count] : []));
    const networks = added.flatMap((a) => ('network' in a ? [a.network] : []));
    if (added.length > 0) {
      edit((s) => addNetworks({ ...s, countFiles: [...s.countFiles, ...counts] }, networks));
      setOpenFile((counts[0] ?? networks[0])!.id);
    }
    say(failed.join('  |  '));
  };
  const replace = async (id: string, [picked]: File[]) => {
    if (!picked) return;
    try {
      const upload = await readUpload(picked);
      if (!('count' in upload)) throw new Error('Not a count template (.xlsx)');
      const { dropped } = replaceCount(study, id, upload.count);
      edit((s) => replaceCount(s, id, upload.count).study);
      say(dropped === 0 ? `${picked.name} replaced the old counts` : `${picked.name} replaced the old counts. ${plural(dropped, 'correction')} removed, because the new file has other values there`);
    } catch (error) {
      say(`${picked.name}: ${(error as Error).message}`);
    }
  };
  const removeCount = (id: string) =>
    edit((s) => ({
      ...s,
      countFiles: s.countFiles.filter((f) => f.id !== id),
      corrections: Object.fromEntries(Object.entries(s.corrections).filter(([key]) => !key.startsWith(`${id}|`))),
    }));
  const setFile = (id: string, change: Partial<CountFile>) =>
    edit((s) => ({ ...s, countFiles: s.countFiles.map((f) => (f.id === id ? { ...f, ...change } : f)) }));
  const confirmed = study.locationsConfirmed === results.locations;

  const used = study.periods.filter((p) => p.used);

  return (
    <main className="screen">
      <div className="content">
        <Title text="Setup" step="setup" go={go} />
        <Section title="Count times" tools={<span>Peak hours from <button type="button" className="link flush" onClick={() => go('trips')}>Trip generation</button></span>}>
          <div className="scroll">
            <table>
              <thead><tr><th>Period</th><th>Day</th><th>Count start</th><th>Count end</th><th>Peak hour</th></tr></thead>
              <tbody>
                {used.map((p) => {
                  const change = (value: Partial<typeof p>, key: string) =>
                    edit((s) => ({ ...s, periods: s.periods.map((q) => (q.id === p.id ? { ...q, ...value } : q)) }), `${p.id} ${key}`);
                  const peaks = [...new Set(results.nodes.map((n) => results.slots.get(slotKey(n, p.id))?.peak ?? null))].filter((x) => x !== null);
                  return (
                    <tr key={p.id}>
                      <th scope="row">{p.name}</th>
                      <td>{p.day}</td>
                      <td><input type="text" aria-label={`${p.name} count start`} value={p.start} onChange={(e) => change({ start: e.target.value }, 'start')} /></td>
                      <td><input type="text" aria-label={`${p.name} count end`} value={p.end} onChange={(e) => change({ end: e.target.value }, 'end')} /></td>
                      <td>{peaks.length === 0 ? '–' : peaks.length === 1 ? `${formatTime(peaks[0]!)} to ${formatTime(peaks[0]! + 60)}` : 'By intersection'}</td>
                    </tr>
                  );
                })}
                {used.length === 0 && <tr><td colSpan={5} className="muted">No peak hour selected</td></tr>}
              </tbody>
            </table>
          </div>
          <Field label="Peak hour method" width={300}>
            <select value={study.peakHour} onChange={(e) => set({ peakHour: e.target.value as Study['peakHour'] })}>
              <option value="common">Network peak hour (default)</option>
              <option value="own">Intersection peak hour</option>
            </select>
          </Field>
        </Section>

        <Section title="Files">
          <Template results={results} say={say} />
          <Drop multiple accept=".xlsx,.xls,.csv" add={add}>Drop count files (.xlsx) and Synchro networks (.csv) here, or <u>browse</u></Drop>

        {results.files.length > 0 && (
          <>
            <h3>Counts</h3>
            <div className="card">
              {results.files.map((f) => (
                <FileRow key={f.file.id} id={f.file.id} name={f.file.name} open={openFile === f.file.id} toggle={setOpenFile}
                  about={plural(f.intids.length, 'intersection')} errors={f.problems.length + (f.file.trucksIncluded === null ? 1 : 0)}
                  remove={() => { if (window.confirm(`Remove ${f.file.name} and its corrections?`)) removeCount(f.file.id); }}>
                  <CountDetails f={f} results={results} edit={edit} go={go} setFile={setFile} replace={(files) => void replace(f.file.id, files)} />
                </FileRow>
              ))}
            </div>
          </>
        )}
        {study.networks.length > 0 && (
          <>
            <h3>Synchro networks</h3>
            <div className="card">
              {study.networks.map((f) => {
                const network = results.networks.get(f.id)!;
                const nodes = [...new Set(network.movements.map((m) => m.node))].sort((a, b) => a - b);
                return (
                  <FileRow key={f.id} id={f.id} name={f.name} open={openFile === f.id} toggle={setOpenFile}
                    about={[...(f.id === study.existingNetwork ? ['Existing'] : []), ...study.futureYears.filter((y) => y.network === f.id && y.year.trim() !== '').map((y) => y.year.trim())].join(', ') || 'Not assigned'} errors={network.problems.length} remove={() => edit((s) => removeNetwork(s, f.id))}>
                    <label className="check">
                      <input type="radio" name="existing" checked={f.id === study.existingNetwork} onChange={() => edit((s) => setExisting(s, f))} />
                      Use for Existing
                    </label>
                    <span className="muted">{plural(nodes.length, 'intersection')}: {nodes.join(', ')}</span>
                    {network.problems.length > 0 && (
                      <ul className="problems">
                        {network.problems.slice(0, 50).map((p, i) => <li key={i}><span className="grow">Line {p.line}: {p.message}</span></li>)}
                        {network.problems.length > 50 && <li>{network.problems.length - 50} more</li>}
                      </ul>
                    )}
                  </FileRow>
                );
              })}
            </div>
          </>
        )}

        </Section>

        {results.network && results.files.length > 0 && (
          <Section title="Count locations" tools={<Confirmed on={confirmed} label="Count locations confirmed" set={(on) => set({ locationsConfirmed: on ? results.locations : '' })} />}>
            <Locations results={results} setFile={setFile} />
            <Names results={results} setFile={setFile} />
          </Section>
        )}
      </div>
    </main>
  );
}

/** The count template with its dates, times and INTIDs filled in. */
function Template({ results, say }: { results: Results; say: Props['say'] }) {
  const [date, setDate] = useState(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  });
  const [hours, setHours] = useState<'day' | 'periods'>('day');
  const nodes = [...new Set(results.network?.movements.map((m) => m.node))].sort((a, b) => a - b);
  const save = () => {
    const windows = results.periods.map(periodWindow);
    const wrong = hours === 'periods' && windows.find((w) => typeof w === 'string');
    if (date === '') return say('Enter a count date');
    if (typeof wrong === 'string') return say(wrong);
    const periods = hours === 'day' ? [{ start: 0, end: 1440 }] : windows.filter((w) => typeof w !== 'string');
    if (periods.length === 0) return say('No peak period selected');
    try {
      download('Traffic count template.xlsx', writeXlsx(fillCountTemplate({ dates: [date], periods, nodes, network: results.network })) as BlobPart, XLSX);
      say('');
    } catch (error) {
      say((error as Error).message);
    }
  };
  return (
    <section className="card pad stack">
      <h3>Count template</h3>
      <div className="row">
        <Field label="Count date" width={180}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Times, every 15 minutes" width={260}>
          <select value={hours} onChange={(e) => setHours(e.target.value as typeof hours)}>
            <option value="day">24 hours</option>
            <option value="periods">Peak periods above</option>
          </select>
        </Field>
        <button type="button" className="outline" onClick={save}><Icon name="download" />Download template</button>
      </div>
      <span className="muted">{nodes.length === 0 ? 'INTID is blank. Add the Synchro network first to fill it in' : `INTID: ${nodes.join(', ')}`}. Leave rows blank where nothing was counted</span>
    </section>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function FileRow({ id, name, about, errors, open, toggle, remove, children }: {
  id: string;
  name: string;
  about: string;
  errors: number;
  open: boolean;
  toggle: (id: string | null) => void;
  remove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="file">
      <div className={open ? 'filehead open' : 'filehead'}>
        <button type="button" aria-expanded={open} onClick={() => toggle(open ? null : id)}>
          <strong>{name}</strong>
          <span className="muted grow">{about}</span>
          <Chip good={errors === 0}>{errors === 0 ? 'Ready' : plural(errors, 'error')}</Chip>
        </button>
        <button type="button" className="icon" aria-label={`Remove ${name}`} onClick={remove}><Cross /></button>
      </div>
      {open && <div className="filebody">{children}</div>}
    </div>
  );
}

function CountDetails({ f, results, edit, go, setFile, replace }: {
  f: FileResult;
  results: Results;
  edit: Edit;
  go: Props['go'];
  setFile: (id: string, change: Partial<CountFile>) => void;
  replace: (files: File[]) => void;
}) {
  const answer = f.file.trucksIncluded;
  // The same problem on many rows is one line. A problem on one row has its own link or button.
  const groups = groupRows(f.problems);
  const single = f.problems.filter((p) => groups.some((g) => g.rows.length < 4 && g.sheet === p.sheet && g.message === p.message));
  const many = groups.filter((g) => g.rows.length >= 4);
  return (
    <>
      <div className="row">
        <Field label="Vehicles sheet" width={260}>
          <select value={answer === null ? '' : String(answer)}
            onChange={(e) => setFile(f.file.id, { trucksIncluded: e.target.value === '' ? null : e.target.value === 'true' })}>
            <option value="">Select</option>
            <option value="false">Excludes trucks</option>
            <option value="true">Includes trucks</option>
          </select>
        </Field>
        <Drop accept=".xlsx" button="Replace file" add={replace} />
      </div>
      {f.problems.length > 0 && (
        <>
          <h3>Errors</h3>
          <ul className="problems">
            {many.map((g) => <li key={`${g.sheet} ${g.message}`}>{g.sheet}{rowsText(g.rows)}: {readable(results.network, 0, g.message)}</li>)}
            {single.slice(0, 100).map((p, i) => <ProblemRow key={i} f={f} p={p} results={results} edit={edit} go={go} />)}
            {single.length > 100 && <li>{single.length - 100} more</li>}
          </ul>
        </>
      )}
      {f.notes.length > 0 && (
        <>
          <h3>Not counted</h3>
          <ul className="notes">{f.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </>
      )}
    </>
  );
}

function ProblemRow({ f, p, results, edit, go }: { f: FileResult; p: TemplateProblem; results: Results; edit: Edit; go: Props['go'] }) {
  const at = locate(results, f, p);
  const empty = /^(\S+) has no counts at intersection (\d+)\./.exec(p.message);
  const cells = empty ? blankCells(f, Number(empty[2]), empty[1]!) : [];
  return (
    <li>
      <span className="grow">{p.sheet}{p.row === null ? '' : ` row ${p.row}`}: {readable(results.network, 0, p.message)}</span>
      {at && (
        <button type="button" className="link"
          onClick={() => go('counts', { node: at.node, period: at.period, sheet: p.sheet, cell: at.header && p.row !== null ? { row: p.row, header: at.header } : null })}>
          Go to
        </button>
      )}
      {cells.length > 0 && (
        <button type="button" className="link"
          onClick={() => edit((s) => ({ ...s, corrections: { ...s.corrections, ...Object.fromEntries(cells.map((c) => [c, { value: '0', reason: 'Not used' }])) } }))}>
          Set to 0
        </button>
      )}
    </li>
  );
}

function Locations({ results, setFile }: { results: Results; setFile: (id: string, change: Partial<CountFile>) => void }) {
  const { network } = results;
  const nodes = [...new Set(network?.movements.map((m) => m.node))].sort((a, b) => a - b);
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>Count file</th><th>INTID</th><th>Synchro node</th></tr></thead>
        <tbody>
          {results.files.flatMap(({ file, intids }) =>
            intids.map((id) => {
              const node = file.nodes[id] ?? id;
              const found = nodes.includes(node);
              return (
                <tr key={`${file.id} ${id}`}>
                  <th scope="row">{file.name}</th>
                  <td>{id}</td>
                  <td>
                    <select aria-label={`Synchro node for INTID ${id}`} className={found ? '' : 'missing'} value={found ? node : ''}
                      onChange={(e) => {
                        const { [String(id)]: _, ...others } = file.nodes;
                        const picked = Number(e.target.value);
                        setFile(file.id, { nodes: e.target.value === '' || picked === id ? others : { ...others, [id]: picked } });
                      }}>
                      {!found && <option value="">Not found</option>}
                      {nodes.map((n) => <option key={n} value={n}>{n}  {nodeName(network, n)}</option>)}
                    </select>
                  </td>
                </tr>
              );
            }),
          )}
          {results.uncounted.map((n) => (
            <tr key={n}><th scope="row">No count</th><td>–</td><td>{n}  {nodeName(network, n)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where a movement goes, such as "EBL2 to Main St (12)", or where an approach comes from, such as "NE from Main St (12)". */
function towards(results: Results, node: number, name: string): string {
  const leg = results.network?.legs.find((l) => l.node === node && l.direction === name);
  if (leg) return `${name} from ${leg.street.trim() ? `${leg.street.trim()} (${leg.neighbor})` : `node ${leg.neighbor}`}`;
  const to = results.network?.movements.find((m) => m.node === node && m.name === name)?.to;
  if (to === undefined) return name;
  const street = results.network?.legs.find((l) => l.node === node && l.neighbor === to)?.street.trim();
  return `${name} to ${street ? `${street} (${to})` : `node ${to}`}`;
}

/** Counted approaches and movements that the engineer matches to Synchro, as at a skewed intersection. */
function Names({ results, setFile }: { results: Results; setFile: (id: string, change: Partial<CountFile>) => void }) {
  if (results.files.every((f) => f.names.length === 0)) return null;
  return (
    <>
      <h3>Match to Synchro names</h3>
      <div className="scroll">
        <table>
          <thead><tr><th>Count file</th><th>INTID</th><th>Counted as</th><th>Vehicles</th><th>In Synchro</th></tr></thead>
          <tbody>
            {results.files.flatMap(({ file, names }) =>
              names.map(({ intid, column, vehicles, value, options, required }) => (
                <tr key={`${file.id} ${intid} ${column}`}>
                  <th scope="row">{file.name}</th>
                  <td>{intid}</td>
                  <td>{column}</td>
                  <td>{vehicles.toLocaleString('en-US')}</td>
                  <td>
                    <select aria-label={`Synchro name for ${column} at INTID ${intid}`} className={value === null && required ? 'missing' : ''} value={value ?? ''}
                      onChange={(e) => {
                        const key = `${intid}|${column}`;
                        // Another approach has other turns, so what was set for single turns no longer holds.
                        const others = Object.fromEntries(Object.entries(file.names).filter(([k]) => !k.startsWith(key)));
                        setFile(file.id, { names: e.target.value === '' ? others : { ...others, [key]: e.target.value } });
                      }}>
                      <option value="">Select</option>
                      {options.map((o) => <option key={o} value={o}>{towards(results, file.nodes[intid] ?? intid, o)}</option>)}
                    </select>
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
