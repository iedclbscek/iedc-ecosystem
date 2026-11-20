import assert from 'node:assert/strict';
import test from 'node:test';
import { teamSection } from './teamSections.js';

test('team roles and staff memberships map to the public roster sections', () => {
  const cases = [
    ['President', 'IEDC-1001', 'nodalOfficers'],
    ['Faculty Advisor', '', 'facultyMembers'],
    ['Student Coordinator', 'IEDC-1002', 'coreTeam'],
    ['Student Coordinator', 'IEDC-ST003', 'nodalOfficers'],
    ['Contributor', 'IEDC-1003', 'teamMembers'],
    [null, null, 'teamMembers'],
  ];

  for (const [role, membershipId, section] of cases) {
    assert.equal(teamSection(role, membershipId), section, `${role} / ${membershipId}`);
  }
});
