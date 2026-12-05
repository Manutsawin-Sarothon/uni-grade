import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBuuTerms } from '../buu-import.js';

const accountKey = 'a'.repeat(64);
const incoming = (code, grade = 'A') => ({ code, name:'หัวข้อพิเศษ', credits:3, grade, status:'published' });
const merge = (subjects, courses, updateExisting = false) => {
  let id = 100;
  return mergeBuuTerms({ terms:[{ id:1, name:'เทอม 1/2569', subjects }] },
    [{ key:'1/2569', name:'เทอม 1/2569', subjects:courses }], { accountKey, updateExisting, nextId:() => ++id });
};

test('REG keeps same-name courses with different codes and updates only their own grades', () => {
  const imported = merge([], [incoming('88110001'), incoming('88110002', 'C')]);
  assert.equal(imported.added, 2);
  const courses = imported.data.terms[0].subjects;
  const result = merge(courses, [incoming('88110001', 'B')], true);
  assert.deepEqual(result.data.terms[0].subjects.map(({ regCode, quickGrade }) => [regCode, quickGrade]),
    [['88110001', 'B'], ['88110002', 'C']]);
  assert.equal(courses[0].quickGrade, 'A');
});

test('REG prefers a stored or legacy code to an uncoded title match', () => {
  const subjects = [
    { id:2, name:'หัวข้อพิเศษ', note:'uncoded' },
    { id:3, name:'88110001 · หัวข้อพิเศษ', note:'legacy' },
    { id:4, regCode:'88110002', name:'Renamed', note:'coded' }
  ];
  const result = merge(subjects, [incoming('88110001'), incoming('88110002')]);
  assert.equal(result.added, 0);
  assert.deepEqual(result.data.terms[0].subjects.map(({ regCode, note }) => [regCode, note]),
    [[undefined, 'uncoded'], ['88110001', 'legacy'], ['88110002', 'coded']]);
});

test('REG attaches an unambiguous manual course but keeps ambiguous same-name courses separate', () => {
  const manual = { id:2, name:'หัวข้อพิเศษ', note:'Keep coursework' };
  const single = merge([manual], [incoming('88110001')]);
  assert.equal(single.added, 0);
  assert.equal(single.data.terms[0].subjects[0].regCode, '88110001');
  assert.equal(single.data.terms[0].subjects[0].note, 'Keep coursework');
  const ambiguousIncoming = merge([manual], [incoming('88110001'), incoming('88110002')]);
  assert.equal(ambiguousIncoming.added, 2);
  assert.equal(ambiguousIncoming.data.terms[0].subjects[0].regCode, undefined);
  const ambiguousManual = merge([manual, { ...manual, id:3 }], [incoming('88110001')]);
  assert.equal(ambiguousManual.added, 1);
  assert.equal(ambiguousManual.data.terms[0].subjects[0].regCode, undefined);
});
