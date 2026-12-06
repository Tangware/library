// The studio's page and API addresses, this machine's login and this folder's project name in the studio, for bin/tangware, bin/show.sh and the SessionStart hook.
const { execSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");

const studio = process.env.STUDIO_URL ?? "https://tangware.com/studio";
const api = `${new URL(studio).origin}/api/studio`;
const tokenFile = join(homedir(), ".config/tangware/token");
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const token = () => {
  try {
    return readFileSync(tokenFile, "utf8").trim();
  } catch {
    return "";
  }
};
const requireToken = () => token() || fail("This machine is not signed in to Tanġware, so nothing reaches the studio. Run tangware login, then try again.");
const call = async (url, { method = "GET", token, value } = {}) => {
  const response = await fetch(url, {
    method,
    headers: { ...(value ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: value && JSON.stringify(value),
  }).catch(() => fail(`The studio can't be reached at ${studio}.`));
  const body = await response.json().catch(() => null);
  return { status: response.status, statusText: response.statusText, body, retryAfter: response.headers.get("retry-after") };
};
const refused = ({ status, statusText, body, retryAfter }) => {
  if (status === 401) fail("Your Tanġware login was refused. Run tangware login again.");
  const said = typeof body?.detail === "string" ? body.detail : `The studio answered ${[status, statusText].filter(Boolean).join(" ")}${body ? "" : " with no JSON"}.`;
  fail(retryAfter ? `${said} Try again after ${retryAfter}${/^\d+$/.test(retryAfter) ? " s" : ""}.` : said);
};
const answer = async (url, options) => {
  const got = await call(url, options);
  return got.status === 200 && got.body ? got.body : refused(got);
};
const gitAsk = (args, fallback) => {
  try {
    return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return fallback;
  }
};
// The design this folder is in, as a path in its repo: the nearest folder holding model/pyproject.toml, as git finds its repo's root.
const path = () => {
  const top = gitAsk("rev-parse --show-toplevel", "");
  const folders = gitAsk("rev-parse --show-prefix", "").split("/").filter(Boolean);
  for (let depth = folders.length; depth >= 0; depth--) {
    const folder = folders.slice(0, depth).join("/");
    if (existsSync(join(top, folder, "model/pyproject.toml"))) return folder;
  }
};
// This repo's GitHub owner and name, from its origin remote.
const remote = () => {
  const [, owner, repo] = /github\.com[:/]([^/]+)\/(.+?)(\.git)?$/.exec(gitAsk("remote get-url origin", "")) ?? [];
  return owner && { owner, repo };
};
// The project's name, as the studio has it: the owner, the repo, then "/" and the path.
const repo = () => {
  if (process.env.STUDIO_REPO) return process.env.STUDIO_REPO;
  const found = remote();
  return found ? [found.owner, found.repo, path()].filter(Boolean).join("/") : "";
};
// The project's address in the studio's API, where "~" stands for each "/" of its name.
const projectApi = () => `${api}/repos/${repo().replaceAll("/", "~")}`;

module.exports = { studio, api, tokenFile, fail, token, requireToken, call, refused, answer, repo, path, remote, projectApi };
