import test from 'node:test';
import assert from 'node:assert/strict';
import { createGradeShareId, normalizeGradeReport, SHARE_ID } from '../grade-share.js';

test('share IDs contain only a random reference', () => {
  const ids = Array.from({length:50}, createGradeShareId);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => SHARE_ID.test(id)));
});

test('hidden-grade snapshots remove GPA, grade and all other personal fields', () => {
  const report = normalizeGradeReport({
    t:'เทอม 2', h:true, g:{gpa:3.5,credits:3}, email:'student@example.test',
    s:[{n:'Database Systems',c:3,gr:'B+',score:89,estimated:true,note:'private'}]
  });
  assert.deepEqual(report, {t:'เทอม 2',h:true,g:null,s:[{n:'Database Systems',c:3,gr:null,estimated:false}]});
});

test('grade reports validate numbers, course limits and unknown grades', () => {
  assert.equal(normalizeGradeReport({s:[]}), null);
  assert.equal(normalizeGradeReport({s:Array(501).fill({n:'Course'})}), null);
  const report = normalizeGradeReport({g:{gpa:null},s:[{n:'Course',c:-10,gr:'unknown'}]});
  assert.equal(report.g, null);
  assert.deepEqual(report.s[0], {n:'Course',c:0,gr:null,estimated:false});
});
