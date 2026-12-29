// UI 2.5 Table, Release 1 read form: a real `<table>` (`role="table"`), sticky header, stripes, sortable columns with
// `aria-sort`, one-line cells with an ellipsis and the full text in `title` (UI-925). No editing, selection or column
// chooser (Entry and later). Virtualisation above 200 rows is the Projects screen's request (R1S-D8).
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export interface Column<T> {
  key: string;
  /** A node for a column whose heading is a control (OWN-D112: "select all"). */
  header: ReactNode;
  /** `groupKey` (additive, R1PR-D1) is the heading the row is listed under when the table is grouped; a row listed under several headings renders once per heading. */
  render: (row: T, groupKey?: string) => ReactNode;
  /** A sortable column gives the value to compare; others are not sortable. */
  sortValue?: (row: T) => string | number | null;
  numeric?: boolean;
  /** The plain text for the cell tooltip when `render` returns something richer than text. */
  title?: (row: T) => string;
  /**
   * Additive (R1SC-D3, UI-925): the column's width in pixels. When every column gives one the table uses a fixed layout, so a column's width comes
   * from this number and never from the longest text in it (a 200-character title must not widen a column).
   */
  width?: number;
}

export interface SortState { key: string; direction: 'asc' | 'desc' }

/** Additive (R1.24, R1PR-D1): heading rows. Rows are sorted first, then listed under each heading of `order` in turn (a row can sit under several, as Group by Goal needs); a heading with no row is skipped. */
export interface TableGrouping<T> {
  /** The headings a row sits under. */
  of: (row: T) => string[];
  /** The headings in display order. */
  order: readonly string[];
  /** The heading's content (the toggle button wraps it). */
  heading: (key: string, count: number) => ReactNode;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  testId?: (key: string) => string;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption: string;
  testId?: string;
  rowTestId?: (row: T) => string;
  /** Additive (OWN-D12): a stable DOM id for the row. A row with an id is also focusable by script (`tabIndex=-1`, not a tab stop) so a same-page link can scroll to it and focus it. */
  rowId?: (row: T) => string;
  /** Controlled sort (the URL `sort` parameter); the table keeps its own when omitted. */
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  /** Additive (P6a, R1P6A-D1): a table that can scroll sideways must be reachable by keyboard (WCAG 2.1.1, axe `scrollable-region-focusable`). A screen passes the region's name to make the scroll box focusable; without it the markup is unchanged. */
  regionLabel?: string;
  /** Additive (R1PR-D1): heading rows with a collapse toggle each. */
  grouping?: TableGrouping<T>;
  /** Additive (R1PR-D1): a mouse click on the row outside a link or button (UI-305); keyboard users use the row's link. */
  onRowClick?: (row: T) => void;
}

/** The slice of the browser's selection `rowClickOpens` reads. */
export interface SelectionLike { isCollapsed: boolean; toString(): string; containsNode?(node: Node, allowPartialContainment?: boolean): boolean }

/**
 * UI-305, UC-44: whether a click on a row opens it. Not when the click landed on a control of its own (a link, a button, a field), and not
 * when it ends a text selection inside the row: dragging across a title to copy it must leave the planner on the page.
 */
export function rowClickOpens(onControl: boolean, selection: SelectionLike | null, row: Node | null): boolean {
  if (onControl) return false;
  if (selection === null || selection.isCollapsed || selection.toString().trim() === '') return true;
  if (row !== null && typeof selection.containsNode === 'function') return !selection.containsNode(row, true);
  return false;
}

function compare(a: string | number | null, b: string | number | null): number {
  if (a === b) return 0;
  if (a === null) return 1; // empty values last
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'en-US', { numeric: true, sensitivity: 'base' });
}

export function DataTable<T>({ columns, rows, rowKey, caption, testId, rowTestId, rowId, sort, onSortChange, regionLabel, grouping, onRowClick }: DataTableProps<T>) {
  const [local, setLocal] = useState<SortState | null>(null);
  const active = sort === undefined ? local : sort;
  const setSort = (next: SortState | null) => (onSortChange ? onSortChange(next) : setLocal(next));
  const sorted = useMemo(() => {
    const column = active ? columns.find((c) => c.key === active.key) : undefined;
    if (!active || !column?.sortValue) return rows;
    const value = column.sortValue;
    const factor = active.direction === 'asc' ? 1 : -1;
    // empty values stay last in both directions (R1PR-D1: a descending sort used to put them first)
    return [...rows].sort((x, y) => {
      const a = value(x);
      const b = value(y);
      return a === null || b === null ? compare(a, b) : factor * compare(a, b);
    });
  }, [rows, columns, active]);
  const cycle = (key: string) => {
    if (active?.key !== key) setSort({ key, direction: 'asc' });
    else if (active.direction === 'asc') setSort({ key, direction: 'desc' });
    else setSort(null);
  };
  const fixed = columns.length > 0 && columns.every((column) => column.width !== undefined);
  const fixedWidth = fixed ? columns.reduce((sum, column) => sum + (column.width ?? 0), 0) : 0;
  return (
    <div className="table-wrap" {...(regionLabel ? { role: 'region', 'aria-label': regionLabel, tabIndex: 0 } : {})}>
      <table className={fixed ? 'table table-fixed' : 'table'} style={fixed ? { minWidth: fixedWidth } : undefined} data-testid={testId}>
        <caption className="sr-only">{caption}</caption>
        {fixed ? <colgroup>{columns.map((column) => <col key={column.key} style={{ width: column.width }} />)}</colgroup> : null}
        <thead>
          <tr>
            {columns.map((column) => {
              const direction = active?.key === column.key ? active.direction : null;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={column.numeric ? 'num' : undefined}
                  aria-sort={column.sortValue ? (direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none') : undefined}
                >
                  {column.sortValue ? (
                    <button type="button" className="th-sort" onClick={() => cycle(column.key)}>
                      {column.header}
                      <span aria-hidden="true">{direction === 'asc' ? '▲' : direction === 'desc' ? '▼' : ''}</span>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {(() => {
            const seen = new Set<string>();
            const renderRow = (row: T, groupKey: string | undefined, key: string) => {
              const id = rowKey(row);
              const first = !seen.has(id);
              seen.add(id);
              return (
                <tr
                  key={key}
                  data-testid={first ? rowTestId?.(row) : undefined}
                  id={first ? rowId?.(row) : undefined}
                  tabIndex={rowId && first ? -1 : undefined}
                  onClick={onRowClick ? (event) => {
                    const onControl = event.target instanceof Element && event.target.closest('a, button, input, select, textarea, label, [role="button"], .entry-edit, .entry-status, .entry-conflict') !== null;
                    if (!rowClickOpens(onControl, window.getSelection(), event.currentTarget)) return;
                    // OWN-D112: the room around an editable value belongs to it; while its editor is open a click beside it does nothing
                    const own = event.target instanceof Element ? event.target.closest('td') : null;
                    if (own?.querySelector('.entry-edit, .entry-saving, .entry-conflict')) return;
                    const opener = own?.querySelector<HTMLElement>('[data-cell-edit]');
                    if (opener) opener.click(); else onRowClick(row);
                  } : undefined}
                >
                  {columns.map((column) => (
                    <td key={column.key} className={column.numeric ? 'num' : undefined} title={column.title?.(row)}>
                      {column.render(row, groupKey)}
                    </td>
                  ))}
                </tr>
              );
            };
            if (!grouping) return sorted.map((row) => renderRow(row, undefined, rowKey(row)));
            return grouping.order.flatMap((group) => {
              const members = sorted.filter((row) => grouping.of(row).includes(group));
              if (members.length === 0) return [];
              const collapsed = grouping.collapsed.has(group);
              return [
                <tr key={`group:${group}`} className="table-group" data-testid={grouping.testId?.(group)}>
                  <th scope="rowgroup" colSpan={columns.length}>
                    <button type="button" className="table-group-toggle" aria-expanded={!collapsed} onClick={() => grouping.onToggle(group)}>
                      <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
                      {grouping.heading(group, members.length)}
                    </button>
                  </th>
                </tr>,
                ...(collapsed ? [] : members.map((row) => renderRow(row, group, `${group}/${rowKey(row)}`))),
              ];
            });
          })()}
        </tbody>
      </table>
    </div>
  );
}
