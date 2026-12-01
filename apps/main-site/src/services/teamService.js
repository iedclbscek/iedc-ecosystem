import { teamSection } from '../../../../shared/teamSections.js';
import publicApi from './publicApi.js';

const API_BASE_URL = import.meta.env?.VITE_API_URL || (import.meta.env?.DEV ? 'http://localhost:5000' : '');
if (import.meta.env?.PROD && !import.meta.env.VITE_API_URL) throw new Error('VITE_API_URL is required in production');
const rosterUrl = `${API_BASE_URL}/api/public/execom`;
const executiveRole = /\b(?:chief|ceo|coo|cto|cfo|cmo|cio|cco|cqo)\b/i;

function formatMember(member) {
  return {
    id: member.id || member._id,
    name: String(member.user?.name || '').trim() || String(member.name || '').trim() || 'Unknown',
    role: String(member.roleTitle || '').trim() || String(member.role || '').trim() || 'Member',
    image: member.imageUrl || member.user?.image || null,
    membershipId: String(member.user?.membershipId || '').toUpperCase(),
    linkedin: teamSocialUrl(member.linkedin || member.user?.linkedin) || '',
    github: teamSocialUrl(member.github || member.user?.github) || '',
    twitter: teamSocialUrl(member.twitter || member.user?.twitter) || '',
  };
}

function formatRoster(members) {
  return members.filter(member => member?.id || member?._id).map(formatMember);
}

export function teamSocialUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text.replace(/^\/\//, '')}`);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export async function getTeamYears(signal) {
  const { data } = await publicApi.get(`${rosterUrl}/years`, {
    params: { includeRoster: true },
    signal,
  });
  const years = Array.isArray(data) ? data : data?.years ?? data?.data;
  if (!Array.isArray(years)) throw new Error('Team years response is invalid');
  if (data?.roster != null && !Array.isArray(data.roster)) throw new Error('Team roster response is invalid');
  const publishedYears = years.filter(year => typeof year === 'string' || Number.isFinite(year))
    .map(year => String(year).trim()).filter(Boolean);
  return {
    years: [...new Set(publishedYears)].sort((a, b) => b.localeCompare(a)),
    roster: Array.isArray(data?.roster) ? formatRoster(data.roster) : undefined,
  };
}

export async function getTeamRoster(year, signal) {
  const { data } = await publicApi.get(rosterUrl, { params: { year }, signal });
  if (!Array.isArray(data?.years)) throw new Error('Team roster response is invalid');
  const yearData = data.years.find(entry => entry?.year != null && String(entry.year) === String(year));
  if (!yearData) return [];
  if (!Array.isArray(yearData.members)) throw new Error('Team roster response is invalid');
  return formatRoster(yearData.members);
}

export async function getTeamPreview(signal) {
  const { years: [latestYear], roster } = await getTeamYears(signal);
  if (!latestYear) return [];

  const members = roster ?? await getTeamRoster(latestYear, signal);
  const nodalOfficer = members.find(member => member.role.toLowerCase().includes('nodal officer'));
  const executives = [];
  const otherLeaders = [];
  for (const member of members) {
    if (teamSection(member.role, member.membershipId) !== 'coreTeam') continue;
    const leaders = executiveRole.test(member.role) ? executives : otherLeaders;
    leaders.push(member);
  }
  return [nodalOfficer, ...executives, ...otherLeaders].filter(Boolean).slice(0, 4);
}
