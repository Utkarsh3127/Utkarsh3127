// Reads public GitHub data with the GraphQL API and saves profile/data/github.json.
// No token -> prints a message and exits cleanly (render.mjs then uses sample data).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set: skipping fetch. Cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  return json.data;
}

const login = cfg.username;

const base = await gql(
  `query($login:String!){
    user(login:$login){
      createdAt followers{totalCount} following{totalCount}
      starredRepositories{totalCount}
      repositories(ownerAffiliations:OWNER,privacy:PUBLIC,isFork:false,first:100){
        totalCount
        nodes{ stargazerCount languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name}}} }
      }
    }
  }`,
  { login },
);
const u = base.user;

// Lifetime commits / PRs / issues: one query per calendar year.
const startYear = new Date(u.createdAt).getUTCFullYear();
const nowYear = new Date().getUTCFullYear();
let commits = 0, prs = 0, issues = 0;
for (let y = startYear; y <= nowYear; y++) {
  const d = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){
      user(login:$login){ contributionsCollection(from:$from,to:$to){
        totalCommitContributions totalPullRequestContributions totalIssueContributions } } }`,
    { login, from: `${y}-01-01T00:00:00Z`, to: `${y}-12-31T23:59:59Z` },
  );
  const c = d.user.contributionsCollection;
  commits += c.totalCommitContributions;
  prs += c.totalPullRequestContributions;
  issues += c.totalIssueContributions;
}

// Last 12 months calendar for the streak card.
const cal = await gql(
  `query($login:String!){
    user(login:$login){ contributionsCollection{ contributionCalendar{
      totalContributions weeks{ contributionDays{ date contributionCount contributionLevel } } } } } }`,
  { login },
);
const weeks = cal.user.contributionsCollection.contributionCalendar.weeks;
const levelMap = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const days = weeks.flatMap((w) => w.contributionDays.map((d) => ({
  date: d.date, count: d.contributionCount, level: levelMap[d.contributionLevel] ?? 0,
})));

// Languages by bytes across owned, non-fork repos.
const langBytes = {};
let stars = 0;
for (const r of u.repositories.nodes) {
  stars += r.stargazerCount;
  for (const e of r.languages.edges) langBytes[e.node.name] = (langBytes[e.node.name] || 0) + e.size;
}

const out = {
  fetchedAt: new Date().toISOString(),
  followers: u.followers.totalCount,
  following: u.following.totalCount,
  commits, prs, issues, stars,
  repos: u.repositories.totalCount,
  totalContributions: cal.user.contributionsCollection.contributionCalendar.totalContributions,
  days,
  languages: Object.entries(langBytes).map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes),
};

fs.mkdirSync(path.join(here, 'data'), { recursive: true });
fs.writeFileSync(path.join(here, 'data/github.json'), JSON.stringify(out));
console.log(`Saved data for ${login}: ${commits} commits, ${prs} PRs, ${issues} issues, ${stars} stars, ${out.repos} repos.`);
