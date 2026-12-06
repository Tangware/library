const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { createServer } = require("node:http");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const bin = join(__dirname, "../bin");

const studio = async (answer) => {
  const asked = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      asked.push({ url: request.url, body: body && JSON.parse(body) });
      const [status, value, headers] = answer(request.url);
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(value));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}/studio`, asked, close: () => server.close() };
};

const home = () => {
  const folder = mkdtempSync(join(tmpdir(), "tangware-"));
  mkdirSync(join(folder, ".config/tangware"), { recursive: true });
  writeFileSync(join(folder, ".config/tangware/token"), "token");
  const stubs = join(folder, "stubs");
  mkdirSync(stubs);
  writeFileSync(join(stubs, "gh"), "#!/bin/sh\nexit 1\n");
  for (const opener of ["open", "xdg-open"]) writeFileSync(join(stubs, opener), `#!/bin/sh\ntouch "${join(folder, "opened")}"\n`);
  for (const stub of ["gh", "open", "xdg-open"]) chmodSync(join(stubs, stub), 0o755);
  return folder;
};

const cli = (command, args, { cwd, url, folder, repo }) =>
  new Promise((done) => {
    const env = { ...process.env, HOME: folder, STUDIO_URL: url, PATH: `${join(folder, "stubs")}:${process.env.PATH}` };
    delete env.STUDIO_REPO;
    if (repo) env.STUDIO_REPO = repo;
    const child = spawn(join(bin, command), args, { cwd: cwd ?? folder, env });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => done({ code, out, err }));
  });

test("tangware login prints the code and the full sign-in link without opening a browser, and signs in once the code is entered", async () => {
  const server = await studio((url) =>
    url.endsWith("/start") ? [200, { code: "ABCD-1234", secret: "s", url: "/studio/cli-login/" }] : [200, { token: "signed" }],
  );
  const folder = home();
  const { code, out } = await cli("tangware", ["login"], { url: server.url, folder });
  server.close();
  assert.equal(code, 0);
  assert.match(out, /ABCD-1234/);
  assert.ok(out.includes(`${new URL(server.url).origin}/studio/cli-login/`));
  assert.equal(existsSync(join(folder, "opened")), false);
  assert.equal(readFileSync(join(folder, ".config/tangware/token"), "utf8"), "signed");
});

test("tangware link run deep inside a design links the design's folder", async () => {
  const server = await studio(() => [200, { repo: "acme/widget/hardware", url: "/studio/acme/widget/hardware" }]);
  const folder = home();
  const repo = join(folder, "repo");
  mkdirSync(join(repo, "hardware/model/src"), { recursive: true });
  writeFileSync(join(repo, "hardware/model/pyproject.toml"), "");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:acme/widget.git"]);
  const { code } = await cli("tangware", ["link"], { cwd: join(repo, "hardware/model/src"), url: server.url, folder });
  server.close();
  assert.equal(code, 0);
  assert.equal(server.asked[0].body.path, "hardware");
  assert.equal(server.asked[0].url, "/api/studio/projects");
});

test("tangware status exits non-zero with one line when the studio refuses with 429", async () => {
  const server = await studio(() => [429, {}, { "retry-after": "30" }]);
  const { code, out, err } = await cli("tangware", ["status"], { url: server.url, folder: home(), repo: "acme/widget" });
  server.close();
  assert.notEqual(code, 0);
  assert.equal(out, "");
  assert.match(err.trim(), /^[^\n]*429[^\n]*30 s\.$/);
});

test("tangware status exits non-zero when the studio refused to build the commit", async () => {
  const server = await studio(() => [200, { status: "refused", text: "The build was refused." }]);
  const { code } = await cli("tangware", ["status"], { url: server.url, folder: home(), repo: "acme/widget" });
  server.close();
  assert.notEqual(code, 0);
});

test("show.sh exits non-zero with one line when the studio can't be reached", async () => {
  const server = await studio(() => [200, {}]);
  server.close();
  const { code, out, err } = await cli("show.sh", ["state"], { url: server.url, folder: home(), repo: "acme/widget" });
  assert.notEqual(code, 0);
  assert.equal(out, "");
  assert.equal(err.trim().split("\n").length, 1);
});
