#!/usr/bin/env bash
# Checks the published site as a reader's browser gets it. The site reaches readers through a proxy in front of its
# domain, and the proxy's owner can change what it adds to an answer without a commit here: a cookie, a header that
# makes the browser send reports, fetch pages ahead or go elsewhere, a script of its own under /cdn-cgi/, an address on
# another host. The privacy note says our pages set no cookies and run no analytics or tracking script, and names the
# proxy and the host as the ones a page's request reaches, so a page that made the browser ask another host would make
# it untrue. scripts/check-site.sh reads only what the build wrote, so pages.yml runs this check after each publish and
# live-site.yml once a week.
#
# For each path it sends one GET to <origin><path>, follows no redirect and does not try again, since it reads the
# address it is given and not where the proxy sends it. It prints one line for each problem: an answer other than 200,
# or none within the time limit; a header the proxy may add, named below; the text /cdn-cgi/ in the page; and each
# address the browser fetches or plays by itself from outside the site. The last is check-site.sh's own rule, so the
# build and the published site are held to one notion of another host: the pages are saved in a folder and check-site.sh
# reads them, and its outside-address lines are kept. Its other checks refuse a folder of a few pages, so their lines
# are left out. Its page reader stays inside check-site.sh, because test/release/site-words.test.ts runs a copy of that
# script with site-words.sh alone.
#
# It exits 0 with one line naming the origin and the number of pages read when it finds no problem, 1 when it finds
# one or when check-site.sh did not read every page saved, and 2 with its usage line when it is not given an origin and
# at least one path.
set -euo pipefail
usage() {
  echo "usage: check-live-site.sh <origin> <path>..." >&2
  exit 2
}
(($# >= 2)) || usage
origin=$1
shift
paths=("$@")
# <origin><path> is the address read, so an origin with a path or a closing / would read another one.
[[ $origin =~ ^https?://[^/[:space:]]+$ ]] || usage
for path in "${paths[@]}"; do
  [[ $path == /* ]] || usage
done

# Seconds each request may take, its connection included. pages.yml's check of the domain gives each of its requests 5,
# and a page that hangs must end as no answer rather than hold the runner until the job's own limit.
limit=10
# The headers the site never sends and the proxy can add: one that sets a cookie; those that make the browser send
# reports to an address the proxy names; one that makes it fetch pages ahead; link, which can make it fetch from or
# connect to any address and is refused whatever it points at, because the host sends none, so one that appears was
# added on the way; and refresh, which moves the reader to another address by itself, as check-site.sh refuses a page's
# own refresh. A header is compared by its name, in lower case, so a value that names one of them does not count.
headers=(set-cookie report-to nel speculation-rules content-security-policy-report-only reporting-endpoints link refresh)
# An address on a host that cannot exist (.invalid is reserved for that), put at the end of every saved page, where a
# reader that reads the page to its end reports it as fetched from outside the site. Nothing fetches it.
known=https://check-live-site.invalid/

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/pages"

# The problems of the nth path go to problems-n, so the lines come out page by page, in the order the paths were given,
# though check-site.sh reads all the pages at once.
problem() { # <the problem>, of the page at $address, the nth path
  printf '%s: %s\n' "$address" "$1" >>"$work/problems-$n"
}
saved=()
for n in "${!paths[@]}"; do
  address=$origin${paths[n]}
  : >"$work/problems-$n"
  # Emptied first, as curl may write no file for an answer with no body. The request asks for HTML, as a browser's
  # does, so an answer the proxy changes by what was asked for is the one a reader gets.
  : >"$work/page"
  : >"$work/headers"
  if ! code=$(curl -sS --max-time "$limit" -H 'Accept: text/html' -D "$work/headers" -o "$work/page" -w '%{http_code}' "$address"); then
    problem "gives no answer, want 200"
    continue
  fi
  # Header names and values in lower case, since neither the names nor the proxy's challenge value have a case.
  lowered=$(tr -d '\r' <"$work/headers" | tr '[:upper:]' '[:lower:]')
  if [[ $code != 200 ]]; then
    # The proxy marks the check page it shows a request it doubts, which a runner's can be, and that is no fault of the
    # site, so the line says which it was.
    if grep -q -x -E 'cf-mitigated:[[:space:]]*challenge[[:space:]]*' <<<"$lowered"; then
      problem "answers $code with the proxy's check page, want 200"
    else
      problem "answers $code, want 200"
    fi
    continue
  fi
  # A header line starts with its name and a colon; the status line has a space before any colon.
  named=$(awk -F ':' '/^[^[:space:]:]+:/ { print $1 }' <<<"$lowered")
  for header in "${headers[@]}"; do
    if grep -q -x -F -e "$header" <<<"$named"; then problem "answers with the header $header, which the site does not send"; fi
  done
  if grep -q -F '/cdn-cgi/' "$work/page"; then problem "holds the text /cdn-cgi/, which the proxy adds to a page it changes"; fi
  # Named by its place among the paths, which leads check-site.sh's lines back to the path, and ending in .html, the
  # files check-site.sh reads as pages, whatever the path is (/docs/ names no file). The known address goes after the
  # page's last byte, so a page that ends inside a comment or a script, where a browser reads no further either, hides
  # it and fails the run.
  { cat "$work/page" && printf '\n<link rel="stylesheet" href="%s">\n' "$known"; } >"$work/pages/page-$n.html"
  saved+=("$n")
done

unread=0
if ((${#saved[@]} > 0)); then
  # check-site.sh runs here with the machine's own awk, not in the Ubuntu image the build's check runs it in. That is
  # acceptable because a reader that parses nothing, or misses a page, does not report the known address in that page,
  # and that fails the run below. check-site.sh exits 1 on a folder of a few pages whatever it read, so its status says
  # nothing.
  said=$(bash "$root/scripts/check-site.sh" "$work/pages") || true
  outside='^outside address: page-([0-9]+)\.html: (.*)$'
  : >"$work/read"
  while IFS= read -r line; do
    [[ $line =~ $outside ]] || continue
    n=${BASH_REMATCH[1]}
    if [[ ${BASH_REMATCH[2]} == "$known "* ]]; then
      echo "$n" >>"$work/read"
    else
      printf '%s%s: %s\n' "$origin" "${paths[n]}" "${BASH_REMATCH[2]}" >>"$work/problems-$n"
    fi
  done <<<"$said"
  for n in "${saved[@]}"; do
    grep -q -x -F -e "$n" "$work/read" || unread=1
  done
fi

found=0
for n in "${!paths[@]}"; do
  if [[ -s $work/problems-$n ]]; then
    cat "$work/problems-$n"
    found=1
  fi
done
# After the problems found, so a fault of the tools does not hide a real problem of the site.
if ((unread)); then
  echo "check-live-site.sh: scripts/check-site.sh did not read every page saved, so no address was checked" >&2
  exit 1
fi
if ((found == 0)); then
  echo "$origin: no problem found on ${#paths[@]} of its pages"
fi
exit "$found"
