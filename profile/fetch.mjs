// Reads public data from the GitHub GraphQL API and saves it to profile/data/github.json
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'profile/config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set, so nothing was fetched. The cards will use sample data.');
  process.exit(0);
}

const QUERY = `
query($login: String!, $after: String) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount weekday } }
      }
    }
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        languages(first: 12, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
  }
}`;

async function gql(variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query: QUERY, variables })
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GitHub API error: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data.user;
}

try {
  let after = null, first = null, stars = 0;
  const langs = new Map();
  do {
    const user = await gql({ login: cfg.username, after });
    first ??= user;
    for (const repo of user.repositories.nodes) {
      stars += repo.stargazerCount;
      for (const e of repo.languages.edges) langs.set(e.node.name, (langs.get(e.node.name) ?? 0) + e.size);
    }
    const pg = user.repositories.pageInfo;
    after = pg.hasNextPage ? pg.endCursor : null;
  } while (after);

  const cc = first.contributionsCollection;
  const days = [];
  cc.contributionCalendar.weeks.forEach((w, week) =>
    w.contributionDays.forEach(d => days.push({ date: d.date, count: d.contributionCount, weekday: d.weekday, week })));

  const out = {
    username: cfg.username,
    fetchedAt: new Date().toISOString(),
    followers: first.followers.totalCount,
    stats: {
      commits: cc.totalCommitContributions,
      prs: cc.totalPullRequestContributions,
      issues: cc.totalIssueContributions,
      stars,
      repos: first.repositories.totalCount
    },
    calendar: { total: cc.contributionCalendar.totalContributions, days },
    languages: [...langs].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size)
  };
  mkdirSync(path.join(ROOT, 'profile/data'), { recursive: true });
  writeFileSync(path.join(ROOT, 'profile/data/github.json'), JSON.stringify(out, null, 2));
  console.log(`Saved profile/data/github.json for @${cfg.username} (${days.length} days, ${out.languages.length} languages).`);
} catch (err) {
  console.error(String(err.message ?? err));
  process.exit(1);
}
