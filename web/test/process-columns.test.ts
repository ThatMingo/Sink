import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  draggedWidth,
  portMinimum,
  processColumnWidths,
  processGridColumns,
} from '../src/lib/process-columns';

describe('Running Processes: the columns', () => {
  it('makes Port as wide as what stands in it, so the name gets the rest', () => {
    assert.equal(processColumnWidths({}, [], true).port, 36);
    assert.equal(processColumnWidths({}, [[], [5173]], false).port, 36);
    assert.equal(processColumnWidths({}, [[24678]], true).port, 69);
    assert.equal(processColumnWidths({}, [[3000, 3001, 3002, 3003, 3004]], true).port, 124);
  });

  it('keeps a dragged width whatever the rows hold, but room for the button', () => {
    assert.equal(processColumnWidths({ port: 200 }, [], true).port, 200);
    assert.equal(processColumnWidths({ port: 40 }, [[80]], true).port, portMinimum([[80]], true));
    assert.equal(processColumnWidths({ ram: 90 }, [], true).ram, 90);
    assert.equal(processColumnWidths({ ram: 40 }, [], true).ram, 56);
  });

  it('gives the name its least before the others get their full width', () => {
    assert.equal(
      processGridColumns({ port: 124, ram: 70 }, 68),
      'minmax(88px, 1fr) minmax(68px, 124px) minmax(56px, 70px) 28px',
    );
  });

  it('follows the pointer, and stops where the name or the column would get too small', () => {
    assert.equal(draggedWidth('port', 80, -20, 100, 68), 100);
    assert.equal(draggedWidth('port', 80, 5, 100, 68), 75);
    assert.equal(draggedWidth('port', 80, 500, 100, 68), 68);
    assert.equal(draggedWidth('port', 80, -500, 100, 68), 180);
    assert.equal(draggedWidth('ram', 60, -10, -5, 68), 60);
    assert.equal(draggedWidth('ram', 60, 500, 0, 68), 56);
  });
});
