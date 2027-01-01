"""A stand-in `gh` for scripts/live/github.sh.

It sends what nikothine asks of `nikothine-settings` to one throwaway private
repository and refuses every other request. Usage: gh_guard.py <config.json> <gh args>
"""
import json
import os
import re
import subprocess
import sys

FIXED = "nikothine-settings"
FILE = "nikothine.json"
RAW = "Accept: application/vnd.github.raw+json"
THROWAWAY = re.compile(r"nikothine-livetest-[0-9a-f]{12}")
CREATE_KEYS = {"name", "private", "description", "has_issues", "has_projects", "has_wiki"}


class Refused(Exception):
    pass


def description(name):
    return f"Throwaway repository of the nikothine live test {name}"


def real_env(config):
    env = dict(config["env"])
    # Credentials given in the environment travel in the environment only.
    for key in ("GH_TOKEN", "GITHUB_TOKEN"):
        if os.environ.get(f"LIVE_{key}"):
            env[key] = os.environ[f"LIVE_{key}"]
    env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1",
               NO_COLOR="1")
    env.pop("GH_DEBUG", None)
    env.pop("DEBUG", None)
    return env


def plan(config, args, stdin):
    """Returns (kind, args for the real gh, body) or raises Refused."""
    login, name = config["login"], config["name"]
    if not THROWAWAY.fullmatch(name) or not re.fullmatch(r"[A-Za-z0-9-]+", login):
        raise Refused("bad configuration")
    if not args or args[0] != "api":
        raise Refused("only `gh api` is allowed")
    rest = args[1:]
    seen, real = f"repos/{login}/{FIXED}", f"repos/{login}/{name}"

    def body():
        try:
            data = json.loads(stdin())
        except ValueError:
            raise Refused("body is not JSON")
        if not isinstance(data, dict):
            raise Refused("body is not an object")
        return data

    def tail(path, pattern):
        if not path.startswith(seen + "/"):
            raise Refused("another repository")
        end = path[len(seen):]
        if not re.fullmatch(pattern, end):
            raise Refused("unexpected path")
        return real + end

    file = re.escape(FILE)
    if rest == ["user"]:
        return "user", ["user"], None
    if rest == [seen]:
        return "repo", [real], None
    if rest == ["-X", "POST", "user/repos", "--input", "-"]:
        data = body()
        if data.get("name") != FIXED or data.get("private") is not True or set(data) - CREATE_KEYS:
            raise Refused("unexpected repository to create")
        data.update(name=name, private=True, description=description(name))
        return "create", rest, data
    if len(rest) == 1:
        pattern = rf"/contents/{file}(\?ref=[0-9a-f]+)?|/commits\?path={file}&per_page=[0-9]+"
        return "read", [tail(rest[0], pattern)], None
    if len(rest) == 3 and rest[:2] == ["-H", RAW]:
        return "read", ["-H", RAW, tail(rest[2], r"/git/blobs/[0-9a-f]+")], None
    if len(rest) == 5 and rest[:2] == ["-X", "PUT"] and rest[3:] == ["--input", "-"]:
        path = tail(rest[2], rf"/contents/{file}")
        data = body()
        if set(data) - {"message", "content", "sha"}:
            raise Refused("unexpected write")
        return "write", ["-X", "PUT", path, "--input", "-"], data
    raise Refused("unexpected request")


def main(argv):
    with open(argv[0]) as f:
        config = json.load(f)
    args = argv[1:]

    def note(text):
        with open(config["log"], "a") as f:
            f.write(text + "\n")

    try:
        kind, real, data = plan(config, args, sys.stdin.read)
        if kind == "create":
            try:
                os.close(os.open(config["marker"], os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
            except FileExistsError:
                raise Refused("the repository was already created")
    except Refused as why:
        note(f"REFUSED {why}: {' '.join(args)[:200]}")
        sys.stderr.write(f"live test guard refused this request: {why}\n")
        return 1
    done = subprocess.run([config["gh"], "api", *real],
                          input=json.dumps(data).encode() if data is not None else b"",
                          capture_output=True, env=real_env(config), cwd="/")
    status = re.search(rb"HTTP [0-9]{3}", done.stderr)
    note(f"{'ok ' if done.returncode == 0 else 'err'} {' '.join(real)}"
         + (f" ({status.group().decode()})" if status and done.returncode else ""))
    out = done.stdout
    if done.returncode == 0 and kind in ("repo", "create"):
        repo = json.loads(out)
        expected = f"{config['login']}/{config['name']}"
        if str(repo.get("full_name", "")).lower() != expected.lower() or repo.get("private") is not True:
            note("REFUSED GitHub answered with another or a public repository")
            sys.stderr.write("live test guard: unexpected repository\n")
            return 1
        repo["full_name"] = f"{config['login']}/{FIXED}"
        repo["name"] = FIXED
        out = json.dumps(repo).encode()
    sys.stdout.buffer.write(out)
    sys.stderr.buffer.write(done.stderr)
    return done.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
