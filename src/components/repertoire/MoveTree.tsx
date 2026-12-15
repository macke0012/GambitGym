import { useMemo, useState } from 'react';
import type { Color, Repertoire, RepertoireNode } from '../../types';
import { START_EPD } from '../../lib/chess-utils';
import { turnOfEpd } from '../../lib/repertoire';
import './MoveTree.css';
import { CaretIcon, NoteIcon } from '../Icons';

export interface MoveTreeProps {
  repertoire: Repertoire;
  currentMoves: string[];
  onSelectPath: (moves: string[]) => void;
}

const MAX_DEPTH = 40;
const MAX_NODES = 400;

interface TreeNode {
  key: string;
  san: string;
  ply: number;
  pathMoves: string[];
  hasGap: boolean;
  note?: string;
  children: TreeNode[];
}

function buildMoveTree(
  nodes: Record<string, RepertoireNode>,
  color: Color,
): { roots: TreeNode[]; truncated: boolean } {
  let visitedCount = 0;
  let truncated = false;

  function walk(epd: string, pathMoves: string[], pathVisited: Set<string>): TreeNode[] {
    const node = nodes[epd];
    if (!node || node.moves.length === 0) return [];

    const result: TreeNode[] = [];

    for (const move of node.moves) {
      if (visitedCount >= MAX_NODES) {
        truncated = true;
        break;
      }
      if (pathVisited.has(move.resultEpd)) {
        continue;
      }

      visitedCount += 1;
      const nextPath = [...pathMoves, move.san];
      const resultNode = nodes[move.resultEpd];
      const hasGap =
        turnOfEpd(move.resultEpd) === color && (resultNode?.moves.length ?? 0) === 0;
      const note = resultNode?.note?.trim() ? resultNode.note : undefined;

      let children: TreeNode[] = [];
      if (nextPath.length < MAX_DEPTH) {
        const nextVisited = new Set(pathVisited);
        nextVisited.add(move.resultEpd);
        children = walk(move.resultEpd, nextPath, nextVisited);
      } else if ((resultNode?.moves.length ?? 0) > 0) {
        truncated = true;
      }

      result.push({
        key: nextPath.join(' '),
        san: move.san,
        ply: nextPath.length,
        pathMoves: nextPath,
        hasGap,
        note,
        children,
      });
    }

    return result;
  }

  const roots = walk(START_EPD, [], new Set([START_EPD]));
  return { roots, truncated };
}

function formatMovePrefix(ply: number): string {
  const moveNumber = Math.ceil(ply / 2);
  return ply % 2 === 1 ? `${moveNumber}.` : `${moveNumber}…`;
}

function pathsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export default function MoveTree({ repertoire, currentMoves, onSelectPath }: MoveTreeProps) {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());

  const { roots, truncated } = useMemo(
    () => buildMoveTree(repertoire.nodes, repertoire.color),
    [repertoire.nodes, repertoire.color],
  );

  if (roots.length === 0) {
    return (
      <div className="rep-tree-empty muted">
        No moves in this repertoire yet. Play moves on the board or import a PGN to build your outline.
      </div>
    );
  }

  function toggleCollapse(collapseId: string) {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(collapseId)) next.delete(collapseId);
      else next.add(collapseId);
      return next;
    });
  }

  function renderBranch(items: TreeNode[]) {
    return (
      <ul className="rep-tree-list">
        {items.map((item) => {
          const hasChildren = item.children.length > 0;
          const collapseId = `${repertoire.id}\0${item.key}`;
          const isCollapsed = hasChildren && collapsedKeys.has(collapseId);
          const isCurrent = pathsEqual(item.pathMoves, currentMoves);

          return (
            <li key={item.key} className="rep-tree-item">
              <div className="rep-tree-row">
                {hasChildren ? (
                  <button
                    type="button"
                    className="rep-tree-toggle"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? `Expand ${item.san}` : `Collapse ${item.san}`}
                    onClick={() => toggleCollapse(collapseId)}
                  >
                    <CaretIcon />
                  </button>
                ) : (
                  <span className="rep-tree-spacer" aria-hidden="true" />
                )}

                <button
                  type="button"
                  className={`rep-tree-move${isCurrent ? ' current' : ''}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => onSelectPath(item.pathMoves)}
                >
                  <span className="rep-tree-num">{formatMovePrefix(item.ply)}</span>{' '}
                  <span className="rep-tree-san">{item.san}</span>
                  {item.hasGap && (
                    <span className="rep-tree-badge rep-tree-gap" title="Unanswered position">
                      ?
                    </span>
                  )}
                  {item.note && (
                    <span className="rep-tree-badge rep-tree-note" title={item.note} aria-label="Position note">
                      <NoteIcon />
                    </span>
                  )}
                </button>
              </div>

              {hasChildren && !isCollapsed && renderBranch(item.children)}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="rep-tree">
      {renderBranch(roots)}
      {truncated && (
        <div className="rep-tree-truncated muted">
          Outline capped at {MAX_NODES} nodes / {MAX_DEPTH} plies.
        </div>
      )}
    </div>
  );
}
