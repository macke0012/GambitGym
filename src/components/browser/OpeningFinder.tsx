import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { Opening, OpeningIndex } from '../../types';
import OpeningRow from './OpeningRow';
import {
  VOLUMES,
  familyKey,
  formatEcoRange,
  groupByFamily,
  resolveQuickPicks,
  volumeOf,
  type FamilyGroup,
  type Volume,
} from './helpers';

const SEARCH_LIMIT = 50;

export interface OpeningFinderProps {
  index: OpeningIndex;
  selectedId: string | null;
  onSelect: (opening: Opening) => void;
  /** Enter on an opening row: the user is done choosing (the parent moves focus to the detail panel). */
  onCommit: () => void;
}

/** Scroll `el` into view inside `container` only (never the page). */
function revealInContainer(container: HTMLElement, el: HTMLElement, align: 'nearest' | 'center') {
  const box = container.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  // Leave room for the sticky family header when an expanded family is scrolled.
  const stickyHeader = container.querySelector<HTMLElement>('.ob-family-row[aria-expanded="true"]');
  const topInset = stickyHeader && stickyHeader !== el ? stickyHeader.offsetHeight : 0;
  const top = box.top + topInset;
  if (rect.top >= top && rect.bottom <= box.bottom) return;
  if (align === 'center') {
    container.scrollTop += rect.top - box.top - (box.height - rect.height) / 2;
  } else if (rect.top < top) {
    container.scrollTop -= top - rect.top + 4;
  } else {
    container.scrollTop += rect.bottom - box.bottom + 4;
  }
}

/** Left column: search, quick picks and the browse-by-ECO-volume list. */
const OpeningFinder = memo(function OpeningFinder({ index, selectedId, onSelect, onCommit }: OpeningFinderProps) {
  const selected = selectedId ? index.byId.get(selectedId) : undefined;
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query).trim();
  const searching = deferredQuery !== '';

  const families = useMemo(() => groupByFamily(index.openings), [index]);
  const quickPicks = useMemo(() => resolveQuickPicks(index), [index]);
  const results = useMemo(
    () => (deferredQuery ? index.search(deferredQuery, SEARCH_LIMIT) : []),
    [index, deferredQuery],
  );

  const selectedVolume = selected ? volumeOf(selected.eco) : undefined;
  const [volume, setVolume] = useState<Volume>(selectedVolume ?? 'C');
  const [expanded, setExpanded] = useState<string | null>(
    selected && selectedVolume ? familyKey(selectedVolume, selected.family) : null,
  );

  // When the selection changes (from a chip, a search result, a book move…), reveal it in the browse list.
  const [revealedId, setRevealedId] = useState(selectedId);
  if (selectedId !== revealedId) {
    setRevealedId(selectedId);
    if (selected && selectedVolume) {
      setVolume(selectedVolume);
      setExpanded(familyKey(selectedVolume, selected.family));
    }
  }

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // New search results start at the top. (Runs before the effect below, which may scroll again.)
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [deferredQuery]);

  // Browse list: keep the selected row visible after the selection changes or when leaving search.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !selectedId || searching) return;
    const row = list.querySelector<HTMLElement>(`[data-id="${CSS.escape(selectedId)}"]`);
    if (row) revealInContainer(list, row, 'center');
  }, [selectedId, searching]);

  const toggleFamily = useCallback(
    (group: FamilyGroup, open: boolean, row: HTMLElement) => {
      setExpanded(open ? group.key : null);
      if (open) {
        // Opening a family previews its root line.
        if (group.openings.length > 0) onSelect(group.openings[0]);
      } else {
        // Collapsing a long family from deep inside it: bring its header back into view.
        requestAnimationFrame(() => {
          if (listRef.current) revealInContainer(listRef.current, row, 'nearest');
        });
      }
    },
    [onSelect, setExpanded],
  );

  const changeVolume = (v: Volume) => {
    setVolume(v);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  /** Move keyboard focus through the visible rows; opening rows are selected as focus lands on them. */
  const focusRow = (target: 'first' | 'last' | 'next' | 'prev') => {
    const list = listRef.current;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-row]'));
    if (rows.length === 0) return;
    const current = rows.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (target === 'first') next = 0;
    else if (target === 'last') next = rows.length - 1;
    else if (current < 0) next = 0;
    else next = current + (target === 'next' ? 1 : -1);
    if (next < 0) {
      inputRef.current?.focus();
      return;
    }
    const row = rows[Math.min(next, rows.length - 1)];
    row.focus({ preventScroll: true });
    revealInContainer(list, row, 'nearest');
    const id = row.dataset.id;
    const opening = id ? index.byId.get(id) : undefined;
    if (opening) onSelect(opening);
  };

  const onListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const handled: Record<string, () => void> = {
      ArrowDown: () => focusRow('next'),
      ArrowUp: () => focusRow('prev'),
      Home: () => focusRow('first'),
      End: () => focusRow('last'),
    };
    const action = handled[e.key];
    if (action) {
      e.preventDefault();
      action();
    } else if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.dataset.id) {
      // Enter on an opening: select it and hand over to the detail panel (Enter again starts training).
      e.preventDefault();
      const opening = index.byId.get(e.target.dataset.id);
      if (opening) onSelect(opening);
      onCommit();
    } else if (e.key === 'Escape' || (e.key.length === 1 && e.key !== ' ')) {
      // Type-to-search: printable keys go back to the search box (the character lands there).
      inputRef.current?.focus();
    }
  };

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && query.trim() !== '')) {
      e.preventDefault();
      focusRow('first');
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
    }
  };

  const resultNote = !searching
    ? null
    : results.length === 0
      ? null
      : results.length >= SEARCH_LIMIT
        ? `Top ${SEARCH_LIMIT} matches. Add more words to narrow it down.`
        : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`;

  return (
    <section className="ob-finder" aria-label="Find an opening">
      <div className="ob-search">
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder="Search: Najdorf, B90, e4 c5…"
          aria-label="Search openings by name, ECO code or moves"
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className="ob-search-clear"
            aria-label="Clear search"
            title="Clear (Esc)"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>

      {!searching && (
        <>
          {quickPicks.length > 0 && (
            <div className="ob-chips" aria-label="Popular openings">
              {quickPicks.map(({ label, opening }) => (
                <button
                  key={opening.id}
                  type="button"
                  className={opening.id === selectedId ? 'ob-chip is-selected' : 'ob-chip'}
                  aria-pressed={opening.id === selectedId}
                  title={`${opening.eco} ${opening.name}`}
                  onClick={() => onSelect(opening)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="ob-tabs" role="group" aria-label="ECO volume">
            {VOLUMES.map((v) => (
              <button
                key={v.letter}
                type="button"
                className={v.letter === volume ? 'ob-tab is-active' : 'ob-tab'}
                aria-pressed={v.letter === volume}
                title={v.title}
                onClick={() => changeVolume(v.letter)}
              >
                <span className="ob-tab-letter">{v.letter}</span>
                <span className="ob-tab-label">{v.label}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="ob-list" ref={listRef} onKeyDown={onListKeyDown}>
        {searching ? (
          <>
            {resultNote && <p className="ob-list-note">{resultNote}</p>}
            {results.length === 0 && (
              <p className="ob-list-empty">
                No openings match “{deferredQuery}”. Try a name (“Najdorf”), an ECO code (“B90”) or moves (“e4 c5 Nf3”).
              </p>
            )}
            {results.map((opening) => (
              <OpeningRow
                key={opening.id}
                opening={opening}
                selected={opening.id === selectedId}
                onSelect={onSelect}
              />
            ))}
          </>
        ) : (
          families[volume].map((group) => {
            const isOpen = expanded === group.key;
            return (
              <FamilySection
                key={group.key}
                group={group}
                expanded={isOpen}
                // Only the open family cares about the selection, so the others skip re-rendering.
                selectedId={isOpen ? selectedId : null}
                onToggle={toggleFamily}
                onSelect={onSelect}
              />
            );
          })
        )}
      </div>
    </section>
  );
});

export default OpeningFinder;

interface FamilySectionProps {
  group: FamilyGroup;
  expanded: boolean;
  selectedId: string | null;
  onToggle: (group: FamilyGroup, open: boolean, row: HTMLElement) => void;
  onSelect: (opening: Opening) => void;
}

const FamilySection = memo(function FamilySection({
  group,
  expanded,
  selectedId,
  onToggle,
  onSelect,
}: FamilySectionProps) {
  const count = group.openings.length;
  const range = formatEcoRange(group.ecoMin, group.ecoMax);
  return (
    <div className="ob-family">
      <button
        type="button"
        className="ob-family-row"
        data-row=""
        aria-expanded={expanded}
        title={`${group.family}: ${count} ${count === 1 ? 'line' : 'lines'}, ECO ${range}`}
        onClick={(e) => onToggle(group, !expanded, e.currentTarget)}
      >
        <span className="ob-chevron" aria-hidden>
          ›
        </span>
        <span className="ob-family-name">{group.family}</span>
        <span className="ob-family-count">{count}</span>
        <span className="ob-eco-range">{range}</span>
      </button>
      {expanded && (
        <div className="ob-variations" role="group" aria-label={`${group.family} lines`}>
          {group.openings.map((opening) => (
            <OpeningRow
              key={opening.id}
              opening={opening}
              selected={opening.id === selectedId}
              onSelect={onSelect}
              inFamily
            />
          ))}
        </div>
      )}
    </div>
  );
});
