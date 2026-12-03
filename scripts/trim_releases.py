#!/usr/bin/env python3
"""Release 保留策略执行器：删除旧 GitHub Release，只保留最近 N 个（默认 5）。

**当前状态＝策略已定但暂缓执行**（用户 2026-12-03 决定：GitHub 空间不够时再跑）。

用法：
    python3 scripts/trim_releases.py --dry-run          # 只列要删的，不动服务器（无需 token）
    umask 077 && read -rs PAT && printf '%s\\n' "$PAT" > /tmp/gh_pat && unset PAT
    python3 scripts/trim_releases.py --yes              # 真删（token 默认从 /tmp/gh_pat 读，跑完即 rm）

要点（务必照此执行）：
- **只删 Release、保留全部 git tag**＝调 `DELETE /repos/{o}/{r}/releases/{id}`，绝不加 `--cleanup-tag`/不删 refs/tags：
  tag 是发布锚点，保留后才能像 0.4.11 那样重推 tag 让 CI 重建 Release。
- 排序口径＝`published_at` 倒序（缺则 `created_at`），保留前 N 个；当前实测保留 `0.4.20/0.4.17/0.4.16/0.4.15/0.4.12`。
- PAT 取最小权限：Fine-grained → 仅 `articlewriter-obsidian` → **Contents: Read and write**（无需 Administration）。
  token 只在运行时从文件读，脚本不打印、不写日志。
- 市场安全性：Obsidian 社区目录当前提交版本都在保留范围内（0.4.12+），删 0.4.11 及更早不影响市场安装；
  若将来市场仍指向某个将被删的版本号，先把该版本号加进保留名单（`--keep` 调大即可）。
- 顺带收益：0.0.7–0.0.14 那批旧 Release 挂着 4–5 个资产（含已废弃的 `WRITING_GUIDE.md`/zip），删掉即清理掉这些违规资产。
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request

OWNER, REPO = "gengbl", "articlewriter-obsidian"
API = f"https://api.github.com/repos/{OWNER}/{REPO}"
TOKEN_FILE = "/tmp/gh_pat"


def req(method, url, token=None):
    r = urllib.request.Request(url, method=method)
    r.add_header("Accept", "application/vnd.github+json")
    r.add_header("X-GitHub-Api-Version", "2022-11-28")
    if token:
        r.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(r, timeout=60) as f:
            body = f.read()
            return f.status, (json.loads(body) if body else {})
    except urllib.error.HTTPError as e:
        return e.code, (json.loads(e.read() or b"{}") or {})


def list_releases(token):
    items, page = [], 1
    while True:
        code, data = req("GET", f"{API}/releases?per_page=100&page={page}", token)
        if code != 200:
            sys.exit(f"列出 Release 失败 HTTP {code}: {data.get('message')}")
        if not data:
            return items
        items += data
        if len(data) < 100:
            return items
        page += 1


def version_key(tag):
    return [int(p) for p in tag.split(".") if p.isdigit()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", type=int, default=5)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--yes", action="store_true")
    a = ap.parse_args()

    token = None
    if not a.dry_run:
        try:
            token = open(TOKEN_FILE).read().strip().splitlines()[0]
        except Exception:
            sys.exit(f"读不到 token：先 `umask 077 && read -rs PAT && printf '%s\\n' \"$PAT\" > {TOKEN_FILE}`，或先跑 --dry-run")
        code, data = req("GET", API, token)
        if code != 200:
            sys.exit(f"token 校验失败 HTTP {code}：{data.get('message')}")
        print(f"token 校验 OK：owner={data.get('owner', {}).get('login')} permissions={data.get('permissions')}")

    rels = list_releases(token)
    rels.sort(key=lambda r: (r.get("published_at") or r.get("created_at") or "", r["id"]), reverse=True)
    keep, drop = rels[: a.keep], rels[a.keep :]
    print(f"Release 总数={len(rels)}  保留={len(keep)}  待删={len(drop)}")
    print("保留：" + ", ".join(r["tag_name"] for r in keep))
    for r in drop:
        print(f"  DELETE {r['tag_name']:<8} id={r['id']} assets={len(r['assets'])} published={r.get('published_at')}")
    if a.dry_run:
        print("\n--dry-run：未做任何改动")
        return
    if not a.yes:
        sys.exit("\n未加 --yes，拒绝执行删除")

    ok = fail = 0
    for r in drop:
        code, data = req("DELETE", f"{API}/releases/{r['id']}", token)
        good = code == 204
        ok += good
        fail += not good
        print(f"  {'OK ' if good else 'ERR'} {r['tag_name']} -> HTTP {code}" + ("" if good else f" {data.get('message')}"))
        time.sleep(0.4)
    left = list_releases(token)
    print(f"\n删除完成 ok={ok} fail={fail}；剩余 Release={len(left)}")
    print("剩余：" + ", ".join(sorted((x["tag_name"] for x in left), key=version_key)))


if __name__ == "__main__":
    main()
