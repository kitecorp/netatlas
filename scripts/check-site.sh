#!/usr/bin/env bash
# Checks the site scripts/build-site.sh built into the folder named, before it is published. It fails when a page has
# no built page (docs/<name>.md is built as docs/<name>.html, the landing page is index.html, the first page, the docs
# index docs/index.html and the privacy note privacy.html), when a page cannot be reached from the landing page by the
# site's links, when a built page's footer does not link the privacy note and the docs index, when the docs index does
# not link each docs page once, when the landing page's install command names another version than
# charts/netatlas/Chart.yaml, when a built page's footer does not hold the README's "Made by" credit, when the site says
# placeholder, coming soon or Company plan, or names a price, when a file the build wrote or a file a public page is
# written from says one of the words scripts/site-words.sh finds, when a page shows a Mermaid block as code, when a page
# or a published SVG holds any
# script but the landing page's one JSON-LD block, which no browser runs (a refresh, which moves the reader to another
# address by itself, counts as one), or makes the browser fetch or play anything from another host (only a link a
# person follows may leave the site), or when a link leads nowhere: a link or a picture that stays on the site, a
# page's, a style sheet's or an SVG's, must lead to a file the build wrote, a link with a fragment to an id that file
# holds, and a link that leaves the site must be a well-formed http, https or mailto address. The README is GitHub's first page and is not built, so its own relative links are checked
# against the repository and the built docs pages, and the app's links to the site against the built pages.
#
# What search engines and link previews read is checked too: every page has its row in site/data/pages.toml, a title
# of 1 to 60 characters and a description of 50 to 155 that no other page shares and that its Open Graph names repeat,
# one canonical address, the Open Graph picture, X's large card, an icon, one h1, a language, alt text on every picture
# with its size, and lazy loading after the first; the sitemap lists every page once; robots.txt names it and shuts
# nothing; the landing page's JSON-LD parses and says what the page says, its demo video as site/data/demo.toml gives
# it; no long paragraph is on two pages; and no page outweighs its budget. Links that leave are not fetched, so the check needs no network and another site being down never fails it.
#
# The second argument is the address the folder was built for, when build-site.sh was given one; it defaults to
# baseURL in site/hugo.toml. Every absolute address of the site is then checked against it, and no built file may still
# name site/hugo.toml's.
set -euo pipefail
if (($# < 1 || $# > 2)) || [[ ! -d $1 ]]; then
  echo "usage: check-site.sh <folder of the built site> [<address it was built for>]" >&2
  exit 2
fi
site=$(cd "$1" && pwd)
root=$(cd "$(dirname "$0")/.." && pwd)
status=0
fail() {
  printf '%s\n' "$*"
  status=1
}
# A value written in HTML, as a reader sees it, for the entities the generator writes.
unescape() {
  sed -e 's/&#39;/'"'"'/g' -e 's/&#34;/"/g' -e 's/&quot;/"/g' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&amp;/\&/g'
}
# The number of characters in a text, not bytes: UTF-8 continuation bytes are left out of the count.
chars() {
  printf '%s' "$1" | LC_ALL=C tr -d '\200-\277' | wc -c | tr -d ' '
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/visible"
# The docs pages, each as the page it is built as, which the docs index must link once each (below).
: >"$work/docs-pages"
listed=0
while IFS= read -r page; do
  listed=$((listed + 1))
  printf '%s\n' "${page%.md}.html" >>"$work/docs-pages"
  [[ -f $site/${page%.md}.html ]] || fail "missing page: $page has no ${page%.md}.html"
done < <(git -C "$root" ls-files 'docs/*.md')
# With no page listed the loop checks nothing, which would read as every page being built.
((listed > 0)) || fail "missing page: git lists no page under docs/"
[[ -f $site/index.html ]] || fail "missing page: no index.html, the landing page"
[[ -f $site/docs/index.html ]] || fail "missing page: no docs/index.html, the docs index"
[[ -f $site/privacy.html ]] || fail "missing page: no privacy.html, the privacy note"

pages=()
while IFS= read -r page; do
  pages+=("$page")
done < <(cd "$site" && find . -type f -name '*.html' | sed 's|^\./||' | LC_ALL=C sort)
styles=()
while IFS= read -r sheet; do
  styles+=("$sheet")
done < <(cd "$site" && find . -type f -name '*.css' | sed 's|^\./||' | LC_ALL=C sort)
# A published SVG is a document too: opened by its address, it runs a script it holds and fetches what it names.
drawings=()
while IFS= read -r drawing; do
  drawings+=("$drawing")
done < <(cd "$site" && find . -type f -name '*.svg' | sed 's|^\./||' | LC_ALL=C sort)

# The site's address: site/hugo.toml's baseURL, or the one the folder was built for. The published site is at the root
# of its host, since crawlers read robots.txt and its sitemap line only there. A folder built for another address may be
# under a path: every link between pages is relative, and CI builds one there to prove it.
configured=$(sed -n "s/^baseURL = '\(.*\)'\$/\1/p" "$root/site/hugo.toml")
[[ $configured =~ ^https://[^/[:space:]]+/$ ]] || fail "address: site/hugo.toml has no line baseURL = 'https://<host>/', the root of a host, where crawlers read robots.txt"
base=${2:-$configured}
[[ $base == https://*/ ]] || fail "address: $base is not an https address that ends in /"
# Every absolute address the build writes comes from that one value, so a folder built for another address names
# site/hugo.toml's nowhere.
if [[ $base != "$configured" ]]; then
  while IFS= read -r file; do
    fail "address: $file names $configured, though the site was built for $base"
  done < <(cd "$site" && grep -r -l -I -F "$configured" . | sed 's|^\./||' | LC_ALL=C sort || true)
fi

# The credit is the paragraph of the README's "Made by" section, which the footer of every page renders, the landing
# page's too. The paragraph is read from the landing page's footer: it links each address the README's section links
# and says what that section says, and every page's footer holds it byte for byte (the page reader below counts it).
credit_links=()
while IFS= read -r link; do
  credit_links+=("$link")
done < <(sed -n '/^## Made by$/,/^## /p' "$root/README.md" | grep -o -E '\]\(https?://[^)]+\)' | sed -E 's/^\]\(//; s/\)$//')
((${#credit_links[@]} > 0)) || fail "no credit: README.md has no ## Made by section that links an address"
# The section's first paragraph as a reader sees it: each [text](address) as its text.
credit_text=$(awk '/^## Made by$/ { on = 1; next } on && /^## / { exit } on && NF { printf "%s%s", said ? " " : "", $0; said = 1; next } on && said { exit }' "$root/README.md" | sed -E 's/\[([^]]*)\]\([^)]*\)/\1/g')
paragraph=$(awk '/<footer[[:space:]>]/ { on = 1 } on && match($0, /<p>.*<\/p>/) { print substr($0, RSTART + 3, RLENGTH - 7); exit } /<\/footer>/ { on = 0 }' "$site/index.html" 2>/dev/null) || true
if [[ -z $paragraph ]]; then
  fail "no credit: the footer of index.html holds no paragraph"
else
  said=$(sed -E 's/<[^>]*>//g' <<<"$paragraph" | unescape)
  [[ $said == "$credit_text" ]] || fail "no credit: the footer of index.html says \"$said\", where README.md's Made by section says \"$credit_text\""
  for link in ${credit_links[@]+"${credit_links[@]}"}; do
    [[ $paragraph == *"href=\"$link\""* ]] || fail "no credit: the Made by paragraph in the footer of index.html does not link $link"
  done
fi

# The install command on the landing page installs the chart's own version, which the build reads from
# charts/netatlas/Chart.yaml, so a release that moves the version moves the command with it.
version=$(sed -n -E 's/^version:[[:space:]]*"?([^"[:space:]]+)"?[[:space:]]*$/\1/p' "$root/charts/netatlas/Chart.yaml")
[[ -n $version ]] || fail "install command: charts/netatlas/Chart.yaml has no version line"
commands=$(sed -E 's/<[^>]*>//g' "$site/index.html" 2>/dev/null | grep -o -E 'helm install netatlas .*') || true
if [[ -z $commands ]]; then
  fail "install command: index.html shows no helm install netatlas command"
else
  while IFS= read -r command; do
    named=$(grep -o -E -- '--version [^[:space:]]+' <<<"$command") || true
    [[ $named == "--version $version" ]] || fail "install command: index.html shows \"$command\", which does not install $version, the version of charts/netatlas/Chart.yaml"
  done <<<"$commands"
fi

# Nothing on the site stands in for what is not made yet, promises what is not, or names a price. The landing page's
# JSON-LD block is read too, and the check of the block below holds that it names no price and no offer.
unfinished='placeholder|coming soon|company plan|(\$|€|£)[[:space:]]*[0-9]|[0-9][[:space:]]*(usd|eur|gbp|dollars?|euros?)([^a-z]|$)|(usd|eur|gbp)[[:space:]]*[0-9]'
while IFS= read -r line; do
  fail "unfinished: ${line:0:200}"
done < <(cd "$site" && grep -r -l -I . | sed 's|^\./||' | LC_ALL=C sort | while IFS= read -r file; do
  grep -n -i -E "$unfinished" "$file" | sed "s|^|$file:|" || true
done)

# netatlas's public pages do not say that it costs nothing, in any words (the maintainer's rule of 30 November 2026,
# kitecorp/netatlas#45). scripts/site-words.sh holds the words and reads every text file the build wrote, so a page's
# text, head and JSON-LD, the pictures' SVG text, the sitemap and robots.txt are all read, and every file named below,
# which GitHub, Artifact Hub or the social picture shows or the site is written from. LICENSE, the fonts' licences and
# the code under src/ are not public pages and are not read.
word_sources=(README.md charts/netatlas/README.md charts/netatlas/Chart.yaml 'docs/*.md' site/hugo.toml 'site/data/*.toml' site/privacy.md e2e/social/card.html)
# A source renamed or moved would otherwise leave the check reading nothing there.
for source in "${word_sources[@]}"; do
  [[ -n $(git -C "$root" ls-files -- "$source") ]] || fail "words: git lists no $source, which the word check reads"
done
word_files=()
while IFS= read -r file; do
  word_files+=("$file")
done < <(git -C "$root" ls-files -- "${word_sources[@]}")
# Every line site-words.sh prints is a refusal. It exits 1 with lines and 0 without; any other status means it did not
# read what it was given, which must not pass as a clean read.
words_in() { # <folder to run it in>, then the folders or files to read, as paths under that folder
  local folder=$1 said code=0 line
  shift
  said=$(cd "$folder" && bash "$root/scripts/site-words.sh" "$@") || code=$?
  ((code <= 1)) || fail "words: scripts/site-words.sh stopped with status $code reading $folder"
  while IFS= read -r line; do
    [[ -z $line ]] || fail "$line"
  done <<<"$said"
}
# An empty list would expand to nothing under bash 3.2's set -u, and the check given no path reads nothing.
((${#word_files[@]} == 0)) || words_in "$root" "${word_files[@]}"
words_in "$site" .

(cd "$site" && find . -type f | sed 's|^\./||' | LC_ALL=C sort) >"$work/files"
# The size of every file the build wrote, in bytes, for the page weights below.
while IFS= read -r file; do
  printf '%s\t%s\n' "$file" "$(wc -c <"$site/$file" | tr -d ' ')"
done <"$work/files" >"$work/sizes"
: >"$work/ids"
: >"$work/links"
: >"$work/head"
: >"$work/jsonld"
: >"$work/paragraphs"
# An empty list would expand to nothing under bash 3.2's set -u, and grep given no file reads its standard input.
if ((${#pages[@]} > 0)); then
  # No page draws a diagram, so Hugo writes a Mermaid block as code of the language mermaid, which GitHub would draw.
  # A page that holds one fails, so a diagram is never published as its source.
  for page in "${pages[@]}"; do
    if grep -q -F 'class="language-mermaid"' "$site/$page"; then fail "diagram not drawn: $page shows a diagram's source as code"; fi
  done
  # Search engines and link previews: every page names one canonical address, its own (the site's address with the
  # page's path under it, a folder's index.html, the first page's and the docs index's, as its folder, so it has one
  # address), a description and the Open Graph title, description, type and address; the sitemap lists each canonical
  # address once, and robots.txt names the sitemap.
  : >"$work/canonical"
  for page in "${pages[@]}"; do
    want=$base$page
    [[ $page == index.html || $page == */index.html ]] && want=$base${page%index.html}
    printf '%s\n' "$want" >>"$work/canonical"
    named=$(grep -o -E '<link rel="canonical" href="[^"]*">' "$site/$page" | sed -E 's/.*href="([^"]*)">/\1/' | tr '\n' ' ') || true
    [[ $named == "$want " ]] || fail "page head: $page names the canonical address(es) '$named', want one, $want"
    grep -q -F "<meta property=\"og:url\" content=\"$want\">" "$site/$page" || fail "page head: $page has no og:url $want"
    for meta in 'name="description"' 'property="og:title"' 'property="og:description"' 'property="og:type"'; do
      grep -q -E "<meta $meta content=\"[^\"]*[^\"[:space:]][^\"]*\">" "$site/$page" || fail "page head: $page has no $meta with text"
    done
    # X reads the Open Graph names, but only this one says to show the picture large; without it a link is bare.
    grep -q -F '<meta name="twitter:card" content="summary_large_image">' "$site/$page" || fail "page head: $page has no twitter:card summary_large_image"
    # The browser's tab and a bookmark show the site's icon, which the link check below holds to a file the build wrote.
    grep -q -E '<link rel="icon" [^>]*href="[^"]+"' "$site/$page" || fail "page head: $page links no icon"
  done
  # A docs page of four sections and subsections or more starts with the list of them, under its title, named On this
  # page for a screen reader. The landing page is one screen after another, with no list.
  for page in "${pages[@]}"; do
    [[ $page == docs/*.html ]] || continue
    sections=$(grep -o -E '<h[23] id="' "$site/$page" | wc -l | tr -d ' ') || true
    ((sections < 4)) || awk 'last ~ /<\/h1>$/ && $0 == "<nav id=\"TableOfContents\" aria-label=\"On this page\">" { found = 1 } { last = $0 } END { exit !found }' "$site/$page" ||
      fail "sections: $page has $sections sections and does not start with the list of them"
  done
  if [[ -f $site/sitemap.xml ]]; then
    grep -o -E '<loc>[^<]*</loc>' "$site/sitemap.xml" | sed -E 's|</?loc>||g' | LC_ALL=C sort >"$work/listed" || true
    LC_ALL=C sort "$work/canonical" >"$work/wanted"
    while IFS= read -r address; do fail "sitemap: sitemap.xml lists $address more than once"; done < <(uniq -d "$work/listed")
    while IFS= read -r address; do fail "sitemap: sitemap.xml does not list $address"; done < <(LC_ALL=C sort -u "$work/listed" | comm -13 - "$work/wanted")
    while IFS= read -r address; do fail "sitemap: sitemap.xml lists $address, which is no page's address"; done < <(LC_ALL=C sort -u "$work/listed" | comm -23 - "$work/wanted")
  else
    fail "sitemap: no sitemap.xml"
  fi
  # robots.txt names the sitemap and speaks to every crawler, and shuts none out of any path. Crawlers read it, since
  # the site is at the root of its host (above), so a line here decides what search engines may index.
  grep -q -F -x "Sitemap: ${base}sitemap.xml" "$site/robots.txt" 2>/dev/null || fail "robots: robots.txt does not name ${base}sitemap.xml"
  grep -q -F -x 'User-agent: *' "$site/robots.txt" 2>/dev/null || fail "robots: robots.txt has no line User-agent: *"
  while IFS= read -r line; do
    fail "robots: robots.txt shuts crawlers out with \"$line\""
  done < <(grep -E '^[[:space:]]*[Dd]isallow:[[:space:]]*[^[:space:]]' "$site/robots.txt" 2>/dev/null || true)
  # Every tag of every page, read as a browser reads it: outside comments and outside the text of a script or style
  # element, with each attribute in double quotes, single quotes or none and its name in any case. The reader writes
  # each id and each link to the files the next program reads, marking as a load what the browser fetches by itself
  # (src, srcset, poster, the href of a stylesheet or of an SVG image, and each address a style sheet, a style element
  # or a style attribute names in url() or @import), with the picture it is a candidate of, so a page's weight counts
  # one file of each picture. It refuses every script (a script element, an on... attribute, or a refresh, which moves
  # the reader to another address by itself), since the site publishes none, but the first JSON-LD block of the landing
  # page, which is data no browser runs; an element that brings in another page or program; and a base element, which
  # moves every relative link. Each link is marked with the part of the page it is in, the footer or the main part, for
  # the rules on what every footer and the docs index link. It reads each published SVG for these and for its ids and
  # links, with its elements' prefixes dropped, as a browser runs svg:script too, and for nothing else, since a drawing
  # is not a page. Every page has one h1 and names its language, every picture has alt text, a picture on the site has
  # its width and height, and every picture after a page's first loads lazily. A video has the browser's own controls
  # and a poster, plays only when asked and fetches nothing before (preload="none"), keeps its place with its width and
  # height, and names with
  # aria-describedby a text of 80 characters or more that says what it shows, since it has no sound; the landing page
  # has one, inside the element with id="demo", the one place the demo plays. The files a video plays are marked as
  # played, not loaded, so a page's weight leaves them out. Outside comments, every page has a footer that holds the
  # Made by paragraph, and no page says that paragraph twice. The reader also writes each page's title and head names,
  # its visible text, the JSON-LD block, and every paragraph of 200 characters or more.
  if ! (cd "$site" && LC_ALL=C CREDIT=$paragraph IDS=$work/ids LINKS=$work/links HEAD=$work/head JSONLD=$work/jsonld PARAGRAPHS=$work/paragraphs VISIBLE=$work/visible awk '
    # The tag that starts s, the text after a "<": its name in tname, its attributes in aname and avalue (na of them),
    # and the position of the ">" that ends it, or 0 when s ends first, as it does at a "<" inside a quoted value.
    function tag(s,    n, p, c, rest, q, e) {
      n = length(s)
      match(s, /^[A-Za-z][A-Za-z0-9:-]*/)
      tname = tolower(substr(s, 1, RLENGTH))
      p = RLENGTH + 1
      na = 0
      while (p <= n) {
        c = substr(s, p, 1)
        if (c == ">") return p
        if (c ~ /[[:space:]]/ || c == "/") { p++; continue }
        rest = substr(s, p)
        match(rest, /^[^[:space:]\/>=]+/)
        if (RLENGTH < 1) RLENGTH = 1
        aname[++na] = tolower(substr(rest, 1, RLENGTH))
        avalue[na] = ""
        p += RLENGTH
        while (p <= n && substr(s, p, 1) ~ /[[:space:]]/) p++
        if (substr(s, p, 1) != "=") continue
        p++
        while (p <= n && substr(s, p, 1) ~ /[[:space:]]/) p++
        q = substr(s, p, 1)
        if (q == "\"" || q == "\047") {
          e = index(substr(s, p + 1), q)
          if (e == 0) return 0
          avalue[na] = substr(s, p + 1, e - 1)
          p += e + 1
        } else {
          rest = substr(s, p)
          match(rest, /^[^[:space:]>]*/)
          avalue[na] = substr(rest, 1, RLENGTH)
          p += RLENGTH
        }
      }
      return 0
    }
    # The value of the attribute named, or "" when the tag has none; had tells whether it has one.
    function attr(name,    k) {
      had = 0
      for (k = 1; k <= na; k++) if (aname[k] == name) { had = 1; return avalue[k] }
      return ""
    }
    function count(s, t,    n, at) {
      n = 0
      while ((at = index(s, t)) > 0) { n++; s = substr(s, at + length(t)) }
      return n
    }
    # Characters, not bytes: UTF-8 continuation bytes are not counted.
    function chars(s) {
      gsub(continuation, "", s)
      return length(s)
    }
    # The text of the element whose id is given, its tags left out, or "" when no element has that id.
    function elementtext(markup, id,    at, before, lt, name, rest, end) {
      if (id == "" || (at = index(markup, "id=\"" id "\"")) == 0) return ""
      before = substr(markup, 1, at)
      lt = 0
      while (match(substr(before, lt + 1), /</)) lt += RSTART
      if (!match(substr(markup, lt + 1), /^[A-Za-z][A-Za-z0-9-]*/)) return ""
      name = tolower(substr(markup, lt + 1, RLENGTH))
      rest = substr(markup, lt)
      rest = substr(rest, index(rest, ">") + 1)
      if ((end = index(tolower(rest), "</" name ">")) > 0) rest = substr(rest, 1, end - 1)
      gsub(/<[^>]*>/, " ", rest)
      gsub(/[[:space:]]+/, " ", rest)
      sub(/^ /, "", rest)
      sub(/ $/, "", rest)
      return rest
    }
    function shown(s) {
      gsub(/[[:space:]]+/, " ", s)
      return "<" (length(s) > 80 ? substr(s, 1, 77) "..." : s) ">"
    }
    function refuse(problem) {
      print problem
      status = 1
    }
    # Each address CSS makes the browser fetch, in url(...) or @import "...", written as a load of the page.
    function styleurls(css,    lower, at, rest, q, end, value) {
      lower = tolower(css)
      while (match(lower, "url\\([[:space:]]*|@import[[:space:]]+[\"\047]")) {
        at = RSTART + RLENGTH
        # An @import names its address in quotes; url() in quotes or in none, up to its ")".
        q = substr(css, at - 1, 1)
        rest = substr(css, at)
        if (q != "\"" && q != "\047") {
          q = substr(rest, 1, 1)
          if (q == "\"" || q == "\047") rest = substr(rest, 2)
          else q = ")"
        }
        end = index(rest, q)
        value = end ? substr(rest, 1, end - 1) : rest
        gsub(/[\t\n\r]/, "", value)
        sub(/[[:space:]]+$/, "", value)
        print page "\turl\t" value "\tloads\t" > links
        css = substr(css, at)
        lower = substr(lower, at)
      }
    }
    function scan(    n, parts, i, s, stop, k, text, raw, rawtext, rel, kind, value, said, css, footer, at, end, \
        visible, gt, h1, html, images, pictures, picture, group, ld, ldseen, capture, type, name, content, rest, para, file, \
        videos, invideo, described, videoin, indemo, demotag, demodepth, svg, infooter, inmain) {
      if (page ~ /\.css$/) { styleurls(doc); return }
      svg = page ~ /\.svg$/
      n = split(doc, parts, /</)
      text = parts[1]
      visible = parts[1]
      rawtext = ""
      css = ""
      picture = ""
      for (i = 2; i <= n; i++) {
        s = parts[i]
        # In an SVG, svg:script is a script element: the prefix of an element name is dropped, from an end tag too.
        if (svg && match(s, /^\/?[A-Za-z][A-Za-z0-9-]*:[A-Za-z]/)) s = (substr(s, 1, 1) == "/" ? "/" : "") substr(s, RLENGTH)
        # The text of a script or style element is not markup: it runs to the element end tag.
        if (rawtext != "" && tolower(substr(s, 1, length(rawtext) + 1)) != "/" rawtext) {
          text = text "<" s
          if (rawtext == "style") css = css "<" s
          if (capture) ld = ld "<" s
          continue
        }
        if (rawtext == "style") styleurls(css)
        if (capture) { printf "%s", ld > jsonld; capture = 0 }
        rawtext = ""
        if (substr(s, 1, 3) == "!--") {
          s = substr(s, 4)
          while (index(s, "-->") == 0 && i < n) s = s "<" parts[++i]
          if ((stop = index(s, "-->")) == 0) break
          text = text substr(s, stop + 3)
          visible = visible " " substr(s, stop + 3)
          continue
        }
        if (s !~ /^[A-Za-z]/) {
          text = text "<" s
          if (substr(s, 1, 1) == "/") {
            if (tolower(s) ~ /^\/picture[[:space:]>]/) picture = ""
            if (tolower(s) ~ /^\/video[[:space:]>]/) invideo = 0
            # The end tag of the element whose id is demo, past the ones of its name opened inside it, ends it.
            if (indemo && tolower(s) ~ ("^/" demotag "[[:space:]>]")) {
              if (--demodepth == 0) indemo = 0
            }
            # A footer or a main part ends at its end tag, past the ones of its name opened inside it.
            if (infooter && tolower(s) ~ /^\/footer[[:space:]>]/) infooter--
            if (inmain && tolower(s) ~ /^\/main[[:space:]>]/) inmain--
            gt = index(s, ">")
            visible = visible " " (gt ? substr(s, gt + 1) : "")
          } else visible = visible "<" s
          continue
        }
        while ((stop = tag(s)) == 0 && i < n) s = s "<" parts[++i]
        text = text "<" s
        if (stop == 0) continue
        raw = substr(s, 1, stop - 1)
        # Inside the element whose id is demo, each element of its own name counts, so its end tag is found past theirs.
        if (indemo && tname == demotag) demodepth++
        if (!indemo && attr("id") == "demo") { indemo = 1; demotag = tname; demodepth = 1 }
        if (tname == "footer") infooter++
        if (tname == "main") inmain++
        if (tname == "script") {
          type = tolower(attr("type"))
          gsub(/[[:space:]]/, "", type)
          if (page == "index.html" && type == "application/ld+json" && !ldseen) {
            ldseen = 1
            capture = 1
            ld = substr(s, stop + 1)
          } else refuse("script: " page " holds " shown(raw) ", and the site publishes no script but the landing page'"'"'s one JSON-LD block")
          rawtext = "script"
        }
        if (tname == "style") { rawtext = "style"; css = substr(s, stop + 1) }
        # What a reader sees is the text of the body: the title in the head is not on the page.
        if (tname == "body") visible = ""
        if (rawtext == "") visible = visible " " substr(s, stop + 1)
        if (tname ~ /^(iframe|frame|object|embed|applet)$/) refuse("embed: " page " holds " shown(raw) ", which brings in another page or program")
        if (tname == "base") refuse("base: " page " holds " shown(raw) ", which moves every relative link")
        if (tname == "h1") h1++
        if (tname == "html") {
          html++
          if (attr("lang") !~ /[^[:space:]]/) refuse("language: " page " does not name its language on its html element")
        }
        if (tname == "title") print page "\ttitle\t" substr(s, stop + 1) > head
        if (tname == "meta") {
          name = attr("name")
          if (name == "") name = attr("property")
          content = attr("content")
          if (name == "description" || name ~ /^og:/) print page "\t" name "\t" content > head
          if (tolower(attr("http-equiv")) ~ /^[[:space:]]*refresh[[:space:]]*$/)
            refuse("script: " page " holds " shown(raw) ", a refresh, which moves the reader to another address by itself")
        }
        if (tname == "picture") picture = "picture" (++pictures)
        if (tname == "img") {
          images++
          value = attr("alt")
          if (!had || value !~ /[^[:space:]]/) refuse("picture: " page " shows " shown(raw) " with no alt text")
          value = attr("src")
          if (value !~ /^([A-Za-z][A-Za-z0-9+.-]*:|\/\/)/ && (attr("width") !~ /^[0-9]+$/ || attr("height") !~ /^[0-9]+$/))
            refuse("picture: " page " shows " shown(raw) " with no width and height, so the page moves when it loads")
          if (images > 1 && tolower(attr("loading")) != "lazy")
            refuse("picture: " page " shows " shown(raw) " as its picture " images ", which does not load lazily")
        }
        if (tname == "video") {
          videos++
          invideo = 1
          videoin[videos] = indemo
          attr("controls")
          if (!had) refuse("video: " page " shows " shown(raw) " with no controls, so a reader cannot play it")
          attr("autoplay")
          if (had) refuse("video: " page " shows " shown(raw) ", which plays by itself")
          if (tolower(attr("preload")) != "none") refuse("video: " page " shows " shown(raw) " without preload=\"none\", so the first load may fetch the video")
          if (attr("poster") !~ /[^[:space:]]/) refuse("video: " page " shows " shown(raw) " with no poster")
          if (attr("width") !~ /^[0-9]+$/ || attr("height") !~ /^[0-9]+$/)
            refuse("video: " page " shows " shown(raw) " with no width and height, so the page moves when it loads")
          described[videos] = attr("aria-describedby")
        }
        group = (tname ~ /^(img|source)$/) ? (picture != "" ? picture : (tname == "img" ? "img" images : "")) : ""
        rel = tolower(attr("rel"))
        for (k = 1; k <= na; k++) {
          # The browser drops tabs and line ends from an address.
          value = avalue[k]
          gsub(/[\t\n\r]/, "", value)
          if (aname[k] ~ /^on/) refuse("script: " page " holds " shown(raw) ", whose " aname[k] " attribute is a script")
          else if (aname[k] == "id") print page "\t" value > ids
          else if (aname[k] ~ /^(href|src|srcset|poster|xlink:href)$/) {
            kind = "loads"
            if (aname[k] == "href" && tname !~ /^(image|use|feimage)$/ && !(tname == "link" && rel != "canonical")) kind = "goes"
            if (aname[k] == "src" && (tname == "video" || (tname == "source" && invideo))) kind = "plays"
            print page "\t" aname[k] "\t" value "\t" kind "\t" (kind == "loads" ? group : "") "\t" (infooter ? "footer" : (inmain ? "main" : "")) > links
          }
          else if (aname[k] == "style") styleurls(value)
        }
      }
      if (rawtext == "style") styleurls(css)
      if (capture) printf "%s", ld > jsonld
      if (svg) return
      if (html != 1) refuse("language: " page " has " html + 0 " html elements, want one")
      if (h1 != 1) refuse("headings: " page " has " h1 + 0 " h1 elements, want one")
      for (k = 1; k <= videos; k++) {
        if (chars(elementtext(text, described[k])) < 80)
          refuse("video: " page " shows a video whose aria-describedby names no text of 80 characters or more, so a reader who cannot watch it has nothing in its place")
      }
      if (page == "index.html") {
        if (videos != 1) refuse("video: index.html shows " videos + 0 " videos, want one, inside the element with id=\"demo\"")
        else if (!videoin[1]) refuse("video: the video of index.html is not inside the element with id=\"demo\"")
      }
      # The visible text of docs/x.html is written to <folder>/docs__x.html.
      file = page
      gsub("/", "__", file)
      file = visibledir "/" file
      print visible > file
      close(file)
      # Every paragraph of 200 characters or more, as text, for the check that no text is on two pages.
      rest = text
      while (match(rest, /<[pP]([[:space:]][^>]*)?>/)) {
        rest = substr(rest, RSTART + RLENGTH)
        if ((end = index(rest, "</p>")) == 0) break
        para = substr(rest, 1, end - 1)
        rest = substr(rest, end + 4)
        gsub(/<[^>]*>/, "", para)
        gsub(/[[:space:]]+/, " ", para)
        sub(/^ /, "", para)
        sub(/ $/, "", para)
        if (chars(para) >= 200) print page "\t" para > paragraphs
      }
      if (credit == "") return
      said = count(text, credit)
      footer = ""
      if ((at = index(text, "<footer")) > 0) {
        footer = substr(text, at)
        if ((end = index(footer, "</footer>")) > 0) footer = substr(footer, 1, end - 1)
      }
      if (count(footer, "<p>" credit "</p>") == 0) refuse("no credit: " page " has no footer that holds the Made by paragraph")
      if (said > 1) refuse("credit twice: " page " says it " said " times")
    }
    BEGIN {
      credit = ENVIRON["CREDIT"]; ids = ENVIRON["IDS"]; links = ENVIRON["LINKS"]; head = ENVIRON["HEAD"]
      jsonld = ENVIRON["JSONLD"]; paragraphs = ENVIRON["PARAGRAPHS"]; visibledir = ENVIRON["VISIBLE"]
      continuation = "[\200-\277]"
    }
    FNR == 1 { if (page != "") scan(); page = FILENAME; doc = "" }
    { doc = doc $0 "\n" }
    END { if (page != "") scan(); exit status }
  ' "${pages[@]}" ${styles[@]+"${styles[@]}"} ${drawings[@]+"${drawings[@]}"}); then
    status=1
  fi

  # Each page's title and description come from its row in site/data/pages.toml, keyed by the file the page is built as,
  # as site/layouts/_partials/path.html gives it (docs/index.html for the docs index, whose address is docs/); every
  # built page has a row, and every row a built page.
  printf '%s\n' "${pages[@]}" >"$work/built-pages"
  rows=$(grep -E '^[[:space:]]*\[' "$root/site/data/pages.toml" 2>/dev/null) || true
  [[ -n $rows ]] || fail "pages: site/data/pages.toml has no row"
  : >"$work/rows"
  row="^[[:space:]]*\\[[[:space:]]*['\"]([^'\"]+)['\"][[:space:]]*\\][[:space:]]*(#.*)?\$"
  while IFS= read -r line; do
    [[ -z $line ]] && continue
    if [[ $line =~ $row ]]; then
      printf '%s\n' "${BASH_REMATCH[1]}" >>"$work/rows"
    else
      fail "pages: site/data/pages.toml has the line \"$line\", which names no page as ['<path>']"
    fi
  done <<<"$rows"
  while IFS= read -r page; do fail "pages: $page has no row in site/data/pages.toml"; done < <(LC_ALL=C sort -u "$work/rows" | LC_ALL=C comm -13 - "$work/built-pages")
  while IFS= read -r page; do fail "pages: site/data/pages.toml has a row for $page, which the site does not build"; done < <(LC_ALL=C sort -u "$work/rows" | LC_ALL=C comm -23 - "$work/built-pages")
  while IFS= read -r page; do fail "pages: site/data/pages.toml has two rows for $page"; done < <(LC_ALL=C sort "$work/rows" | uniq -d)

  # A search result shows about 60 characters of a title and 155 of a description, so each fits, names the page alone,
  # and is what a link preview shows too.
  head_value() { awk -F '\t' -v page="$1" -v name="$2" '$1 == page && $2 == name { print $3; exit }' "$work/head" | unescape; }
  : >"$work/titles"
  : >"$work/descriptions"
  for page in "${pages[@]}"; do
    title=$(head_value "$page" title)
    description=$(head_value "$page" description)
    length=$(chars "$title")
    ((length >= 1 && length <= 60)) || fail "title: $page has a title of $length characters, want 1 to 60: \"$title\""
    [[ $title == "$(head_value "$page" og:title)" ]] || fail "title: the og:title of $page is not its title, \"$title\""
    length=$(chars "$description")
    ((length >= 50 && length <= 155)) || fail "description: $page has a description of $length characters, want 50 to 155: \"$description\""
    [[ $description == "$(head_value "$page" og:description)" ]] || fail "description: the og:description of $page is not its description"
    printf '%s\t%s\n' "$title" "$page" >>"$work/titles"
    printf '%s\t%s\n' "$description" "$page" >>"$work/descriptions"
    # The Open Graph picture, the same on every page, at the site's address.
    [[ $(head_value "$page" og:image) == "${base}social.png" ]] || fail "open graph: $page does not name ${base}social.png as og:image"
    [[ $(head_value "$page" og:image:alt) =~ [^[:space:]] ]] || fail "open graph: $page has no og:image:alt with text"
    [[ $(head_value "$page" og:image:width) == 1280 && $(head_value "$page" og:image:height) == 640 ]] || fail "open graph: $page does not give og:image a width of 1280 and a height of 640"
    [[ $(head_value "$page" og:site_name) == netatlas ]] || fail "open graph: $page does not name netatlas as og:site_name"
  done
  for kind in titles descriptions; do
    while IFS= read -r text; do
      fail "${kind%s}: $(awk -F '\t' -v text="$text" '$1 == text { printf "%s%s", said ? " and " : "", $2; said = 1 }' "$work/$kind") share the ${kind%s} \"$text\""
    done < <(cut -f 1 "$work/$kind" | LC_ALL=C sort | uniq -d)
  done
  # GitHub and the chat apps want the picture as a PNG under 1 MB, best at 1280 by 640.
  if [[ -f $site/social.png ]]; then
    picture=$(file -b "$site/social.png")
    [[ $picture == "PNG image data, 1280 x 640,"* ]] || fail "open graph: social.png is \"$picture\", want a PNG of 1280 by 640"
    bytes=$(wc -c <"$site/social.png" | tr -d ' ')
    ((bytes < 1000000)) || fail "open graph: social.png has $bytes bytes, want under 1,000,000"
  else
    fail "open graph: the build wrote no social.png"
  fi

  # The JSON-LD block says what the landing page says: it parses, names the site's address and the app's version from
  # charts/netatlas/Chart.yaml, and names no price and no offer, as the rest of the site names none (above).
  if [[ ! -s $work/jsonld ]]; then
    fail "structured data: index.html has no JSON-LD block"
  elif ! command -v jq >/dev/null; then
    fail "structured data: jq is not installed, and the check reads the JSON-LD block with it"
  elif ! jq -e . "$work/jsonld" >/dev/null 2>&1; then
    fail "structured data: the JSON-LD block of index.html is not JSON"
  else
    graph() { jq -r --arg type "$1" "[.\"@graph\"[] | select(.\"@type\" == \$type)] | if length == 1 then .[0] | $2 else \"(\(length) nodes of type \(\$type))\" end" "$work/jsonld" 2>/dev/null || echo "(no @graph)"; }
    # Each address on the site the block names leads to a file the build wrote.
    while IFS= read -r address; do
      shown=${address#"$base"}
      shown=${shown%%#*}
      [[ -z $shown || $shown == */ ]] && shown=${shown}index.html
      grep -q -x -F "$shown" "$work/files" || fail "structured data: the block names $address, and the site has no $shown"
    done < <(jq -r --arg base "$base" '.. | strings | select(startswith($base))' "$work/jsonld")
    [[ $(graph WebSite .url) == "$base" ]] || fail "structured data: the WebSite node's url is $(graph WebSite .url), want $base"
    [[ $(graph WebSite .name) == netatlas ]] || fail "structured data: the WebSite node's name is $(graph WebSite .name), want netatlas"
    # The demo video, as site/data/demo.toml gives it: its file, its poster, its length and the day it was recorded.
    demo_seconds=$(awk '/^\[/ { on = ($0 == "[netatlas-demo]"); next } on && $1 == "seconds" && $2 == "=" { print $3 }' "$root/site/data/demo.toml")
    demo_recorded=$(sed -n -E "s/^recorded = '([0-9]{4}-[0-9]{2}-[0-9]{2})'\$/\\1/p" "$root/site/data/demo.toml")
    if [[ ! $demo_seconds =~ ^[0-9]+$ || -z $demo_recorded ]]; then
      fail "structured data: site/data/demo.toml gives no length of netatlas-demo or no day it was recorded"
    else
      [[ $(graph VideoObject .contentUrl) == "${base}docs/demo/netatlas-demo.mp4" ]] || fail "structured data: the VideoObject's contentUrl is $(graph VideoObject .contentUrl), want ${base}docs/demo/netatlas-demo.mp4"
      [[ $(graph VideoObject .thumbnailUrl) == "${base}docs/demo/netatlas-demo.webp" ]] || fail "structured data: the VideoObject's thumbnailUrl is $(graph VideoObject .thumbnailUrl), want ${base}docs/demo/netatlas-demo.webp"
      want=$(printf 'PT%dM%dS' $((demo_seconds / 60)) $((demo_seconds % 60)))
      [[ $(graph VideoObject .duration) == "$want" ]] || fail "structured data: the VideoObject's duration is $(graph VideoObject .duration), want $want, the $demo_seconds seconds of site/data/demo.toml"
      [[ $(graph VideoObject .uploadDate) == "$demo_recorded" ]] || fail "structured data: the VideoObject's uploadDate is $(graph VideoObject .uploadDate), want $demo_recorded, the day site/data/demo.toml says it was recorded"
      for field in name description; do
        [[ $(graph VideoObject ".$field // \"\"") =~ [^[:space:]] ]] || fail "structured data: the VideoObject has no $field"
      done
    fi
    app_version=$(sed -n -E 's/^appVersion:[[:space:]]*"?([^"[:space:]]+)"?[[:space:]]*$/\1/p' "$root/charts/netatlas/Chart.yaml")
    [[ $(graph SoftwareApplication .softwareVersion) == "$app_version" ]] || fail "structured data: softwareVersion is $(graph SoftwareApplication .softwareVersion), want $app_version, the appVersion of charts/netatlas/Chart.yaml"
    # schema.org's other field for what an app costs is named with a word site-words.sh finds, and the word check above
    # reads index.html whole, its JSON-LD included, so it refuses that field.
    [[ $(graph SoftwareApplication 'has("offers")') == false ]] || fail "structured data: the SoftwareApplication node has offers, and the block names no offer and no price"
    # A price in any field of any node: price, priceCurrency, lowPrice, priceSpecification and the like.
    while IFS= read -r field; do
      fail "structured data: a node of the block has $field, and the block names no price"
    done < <(jq -r '[.. | objects | keys[] | select(test("price"; "i"))] | unique | .[]' "$work/jsonld")
  fi

  # A text is in one place: no paragraph of 200 characters or more is on two pages.
  while IFS= read -r text; do
    fail "one text, one place: $(awk -F '\t' -v text="$text" '$2 == text { printf "%s%s", said ? " and " : "", $1; said = 1 }' "$work/paragraphs") both say \"${text:0:80}...\""
  done < <(LC_ALL=C sort -u "$work/paragraphs" | cut -f 2 | LC_ALL=C sort | uniq -d)
fi

# The README is GitHub's first page and the site does not build it, so its own links are checked here as GitHub follows
# them: a relative link or picture leads to a file or folder of the repository, a link to a page under docs/ to the
# page the site built from it and, with a fragment, to an id of that page, and a fragment alone to a heading of the
# README. Links that leave are not fetched, as below.
git -C "$root" ls-files >"$work/tracked"
LC_ALL=C awk -F '\t' '
  # The fragment GitHub gives a heading: its text as shown, in lower case, with every character but a letter, a digit,
  # a space, "-" and "_" left out and each space written "-", and -1, -2 after a heading said before.
  function anchor(h,    inner, a) {
    sub(/[[:space:]]+#+[[:space:]]*$/, "", h)
    while (match(h, /\[[^]]*\]\([^)]*\)/)) {
      inner = substr(h, RSTART + 1, RLENGTH - 1)
      sub(/\]\([^)]*\)$/, "", inner)
      h = substr(h, 1, RSTART - 1) inner substr(h, RSTART + RLENGTH)
    }
    a = tolower(h)
    gsub(/[^a-z0-9 _-]/, "", a)
    gsub(/ /, "-", a)
    if (a in said) { said[a]++; a = a "-" said[a] - 1 } else said[a] = 1
    return a
  }
  function fault(link, problem) {
    printf "README link: README.md links %s, %s\n", link, problem
    bad = 1
  }
  FILENAME ~ /tracked$/ { tracked[$0] = 1; path = $0; while (sub(/\/[^\/]*$/, "", path)) folder[path] = 1; next }
  FILENAME ~ /files$/ { built[$0] = 1; next }
  FILENAME ~ /ids$/ { id[$1 "\t" $2] = 1; next }
  # README.md, outside its fenced code, where a link is text.
  /^[ ]*(```|~~~)/ { fenced = !fenced; next }
  fenced { next }
  {
    line = $0
    if (match(line, /^#+[[:space:]]/)) heading[anchor(substr(line, RLENGTH + 1))] = 1
    gsub(/`[^`]*`/, "", line)
    if (match(line, /^[ ]*\[[^]]+\]:[[:space:]]*[^[:space:]]+/)) { target = substr(line, RSTART, RLENGTH); sub(/^[^:]*:[[:space:]]*/, "", target); link[++links] = target }
    while (match(line, /\]\([^)[:space:]]+/)) { link[++links] = substr(line, RSTART + 2, RLENGTH - 2); line = substr(line, RSTART + RLENGTH) }
    # The logo at the head is a <picture> whose <source> elements name a file for each colour scheme in srcset, one file
    # each, so a srcset is read as one address, as a src is.
    while (match(line, /(src|srcset|href)="[^"]+"/)) { target = substr(line, RSTART, RLENGTH); sub(/^[^"]*"/, "", target); sub(/"$/, "", target); link[++links] = target; line = substr(line, RSTART + RLENGTH) }
  }
  END {
    for (k = 1; k <= links; k++) {
      target = link[k]
      sub(/^</, "", target); sub(/>$/, "", target)
      if (target ~ /^[A-Za-z][A-Za-z0-9+.-]*:/ || target ~ /^\/\//) continue
      checked++
      at = index(target, "#")
      fragment = at ? substr(target, at + 1) : ""
      path = at ? substr(target, 1, at - 1) : target
      sub(/\?.*/, "", path)
      while (sub(/^\.\//, "", path)) {}
      if (path == "") { if (!(fragment in heading)) fault(target, "and README.md has no heading with that fragment"); continue }
      if (path ~ /^\// || path ~ /(^|\/)\.\.(\/|$)/) { fault(target, "which leaves the repository as GitHub shows it"); continue }
      sub(/\/$/, "", path)
      if (!(path in tracked) && !(path in folder)) { fault(target, "which is no file or folder of the repository"); continue }
      if (path !~ /^docs\/[^\/]+\.md$/) continue
      page = path
      sub(/\.md$/, ".html", page)
      if (!(page in built)) fault(target, "and the site has no " page)
      else if (fragment != "" && !((page "\t" fragment) in id)) fault(target, "and " page " has no id " fragment)
    }
    printf "checked %d links of README.md\n", checked
    exit bad
  }
' "$work/tracked" "$work/files" "$work/ids" "$root/README.md" || status=1

# The app's pages, the README and the chart's README, which Artifact Hub shows, link to the site: each such link, at the
# site's address in site/hugo.toml, names a file the build wrote and, with a fragment, an id that file holds. The app
# writes each as a whole address, so it is found here. The README links the demo video there, since GitHub plays no
# video a README names (README.md's Development section says why).
site_videos=0
site_links() { # <what links>, then the paths grep reads
  local what=$1 checked=0 found file url shown fragment
  shift
  site_videos=0
  # Each line grep prints starts with its file, split off at the first colon. -H asks for it: GNU grep, CI's, names the
  # file only when it reads more than one, and a single README is one, where macOS's grep names it whenever it recurses.
  while IFS= read -r found; do
    file=${found%%:*}
    url=${found#*:}
    checked=$((checked + 1))
    shown=$url
    shown=${shown#"$configured"}
    fragment=""
    [[ $shown == *'#'* ]] && fragment=${shown#*#}
    shown=${shown%%#*}
    shown=${shown%%\?*}
    [[ -z $shown || $shown == */ ]] && shown=${shown}index.html
    [[ $shown == *.mp4 ]] && site_videos=$((site_videos + 1))
    if ! grep -q -x -F "$shown" "$work/files"; then
      fail "$what link: $file links $url, and the site has no $shown"
    elif [[ -n $fragment ]] && ! grep -q -x -F "$shown"$'\t'"$fragment" "$work/ids"; then
      fail "$what link: $file links $url, and $shown has no id $fragment"
    fi
  done < <(cd "$root" && grep -H -r -o -E "$(sed 's/[.]/\\./g' <<<"$configured")[^\"'\`[:space:]<>)]*" "$@" 2>/dev/null | LC_ALL=C sort -u || true)
  echo "checked $checked links of the $what to the site"
}
site_links app src
site_links chart charts/netatlas/README.md
site_links README README.md
((site_videos > 0)) || fail "README link: README.md links no video on the site, and the README's demo plays there"

# Every file the build wrote, its size, then every id the page reader found, the docs pages, and every link the reader
# found, read by one awk program.
LC_ALL=C awk -F '\t' -v status="$status" '
  # The value of an attribute as the browser reads it, for the entities the generator writes in one.
  function unescape(s) {
    gsub(/&#34;|&quot;/, "\"", s); gsub(/&#39;/, "\047", s); gsub(/&lt;/, "<", s); gsub(/&gt;/, ">", s)
    gsub(/&amp;/, "\\&", s)
    return s
  }
  # A fragment percent-decoded, as the browser compares it with an id.
  function decode(s,    out, i, c) {
    out = ""
    for (i = 1; i <= length(s); i++) {
      c = substr(s, i, 1)
      if (c == "%" && i + 2 <= length(s) && (substr(s, i + 1, 2) in hex)) { out = out hex[substr(s, i + 1, 2)]; i += 2 }
      else out = out c
    }
    return out
  }
  # The path of a relative link from the folder of a page, with . and .. segments resolved, or "" when it climbs out
  # of the site.
  function resolve(page, path,    n, parts, i, depth, stack, out) {
    sub(/[^\/]*$/, "", page)
    n = split(page path, parts, "/")
    depth = 0
    for (i = 1; i <= n; i++) {
      if (parts[i] == "..") { if (depth == 0) return ""; depth-- }
      else if (parts[i] != "." && parts[i] != "") stack[++depth] = parts[i]
    }
    out = ""
    for (i = 1; i <= depth; i++) out = out (i > 1 ? "/" : "") stack[i]
    if (out == "" || path ~ /\/$/ || (out in folder)) out = out (out == "" ? "" : "/") "index.html"
    return out
  }
  function check(page, link, kind, group, place,    target, fragment, at, key) {
    if (link ~ /^[A-Za-z][A-Za-z0-9+.-]*:/ || link ~ /^\/\//) {
      leaving++
      # Another host may answer anything and learns who reads the page, so the browser fetches and plays nothing from
      # outside the site; only a link a person follows may leave it.
      if (kind != "goes") {
        printf "outside address: %s: %s is fetched from outside the site, and the site asks no other host for anything\n", page, link
        status = 1
        return
      }
      if (link ~ /^\/\//) link = "https:" link
      if (link ~ /^https?:\/\/[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*(:[0-9]+)?([\/?#][^[:space:]<>"]*)?$/) return
      if (link ~ /^mailto:[^[:space:]@<>"]+@[^[:space:]@<>"]+$/) return
      fault(page, link, "is not a well-formed http, https or mailto address")
      return
    }
    staying++
    if (link ~ /^\//) { fault(page, link, "starts at the root of the host, so it works only where the site is served at /"); return }
    at = index(link, "#")
    fragment = at ? substr(link, at + 1) : ""
    target = at ? substr(link, 1, at - 1) : link
    sub(/\?.*/, "", target)
    if (target ~ /(^|\/)index\.html$/) { fault(page, link, "names index.html; a link to the folder gives the page one address"); return }
    if (target == "") target = page
    else if ((target = resolve(page, target)) == "") { fault(page, link, "climbs out of the site"); return }
    # What each footer and the docs index link, for the rules below; a link to a file the build did not write fails
    # here once, as a broken link, and not again as one missing.
    if (kind == "goes" && place == "footer") footed[page SUBSEP target] = 1
    if (kind == "goes" && place == "main" && page == "docs/index.html") listed[target]++
    if (!(target in built)) { fault(page, link, "leads to no built file"); return }
    # Each step a reader can take from the page, for the walk from the landing page below.
    if (kind == "goes") step[page SUBSEP (++steps[page])] = target
    if (fragment != "" && !((target "\t" decode(fragment)) in id)) fault(page, link, "names no id of " target)
    # A video plays only when the reader asks (preload="none"), or opens when a link to it is followed, so its files are
    # not in the weight of the first load; each one a page plays or links stays under the 10 MB a video file may weigh.
    if ((kind == "plays" || target ~ /\.mp4$/) && size[target] > 10000000 && !(target in heavy)) {
      heavy[target] = 1
      printf "weight: %s %s %s, %d bytes, above the 10000000 a video file may weigh\n", page, (kind == "plays" ? "plays" : "links"), target, size[target]
      status = 1
    }
    if (kind == "plays") return
    if (kind != "loads") return
    # For the weight: each candidate of a picture is one way to show it, so the largest counts; any other load counts.
    if (group != "") {
      key = page SUBSEP group
      if (!(key in largest) || size[target] > size[largest[key]]) largest[key] = target
    } else loads[page SUBSEP target] = 1
    if (target ~ /\.(png|jpe?g|gif|webp|avif|svg)$/ && size[target] > 400000 && !(target in heavy)) {
      heavy[target] = 1
      printf "weight: %s loads %s, %d bytes, above the 400000 a picture may weigh\n", page, target, size[target]
      status = 1
    }
  }
  function fault(page, link, problem) {
    printf "broken link: %s: %s %s\n", page, link, problem
    status = 1
  }
  # A file a page loads, counted once for that page.
  function weigh(page, file) {
    if ((page SUBSEP file) in counted) return
    counted[page SUBSEP file] = 1
    weight[page] += size[file]
  }
  BEGIN {
    split("0 1 2 3 4 5 6 7 8 9 A B C D E F", digits, " ")
    for (i = 1; i <= 16; i++) for (j = 1; j <= 16; j++) {
      c = sprintf("%c", (i - 1) * 16 + j - 1)
      hex[digits[i] digits[j]] = c; hex[tolower(digits[i] digits[j])] = c
    }
  }
  FILENAME ~ /sizes$/ { size[$1] = $2; next }
  FILENAME ~ /files$/ {
    built[$0] = 1
    order[++files] = $0
    path = $0
    while (sub(/\/[^\/]*$/, "", path)) folder[path] = 1
    next
  }
  FILENAME ~ /ids$/ { id[$1 "\t" unescape($2)] = 1; next }
  FILENAME ~ /docs-pages$/ { docspage[++docspages] = $0; next }
  {
    value = unescape($3)
    if ($2 != "srcset") { check($1, value, $4, $5, $6); next }
    # A srcset lists candidates separated by commas, each a URL and an optional width or density.
    n = split(value, candidates, ",")
    for (k = 1; k <= n; k++) {
      candidate = candidates[k]
      sub(/^[[:space:]]+/, "", candidate)
      sub(/[[:space:]].*$/, "", candidate)
      if (candidate != "") check($1, candidate, $4, $5, $6)
    }
  }
  END {
    # The landing page is the way into the site: every other page is reached from it by following the site'"'"'s links,
    # the docs index and the privacy note from its footer and each docs page from the docs index, so no page is
    # reachable only by its address.
    reached["index.html"] = 1
    queue[1] = "index.html"
    last = 1
    for (at = 1; at <= last; at++) {
      from = queue[at]
      for (k = 1; k <= steps[from]; k++) {
        to = step[from SUBSEP k]
        if (!(to in reached)) { reached[to] = 1; queue[++last] = to }
      }
    }
    for (k = 1; k <= files; k++) {
      file = order[k]
      if (file ~ /\.html$/ && !(file in reached)) {
        printf "landing page: no link from index.html leads to %s, directly or through other pages\n", file
        status = 1
      }
    }
    # Every page links the privacy note and the docs index from its footer, so each is one step from any page; a link
    # in the top bar or the main part is not the footer'"'"'s.
    for (k = 1; k <= files; k++) {
      file = order[k]
      if (file !~ /\.html$/) continue
      if (!((file SUBSEP "privacy.html") in footed)) { printf "footer: %s does not link privacy.html in its footer\n", file; status = 1 }
      if (!((file SUBSEP "docs/index.html") in footed)) { printf "footer: %s does not link docs/index.html in its footer\n", file; status = 1 }
    }
    # The docs index lists each docs page once, in its main part; its own top bar and footer link some of them too, and
    # those links are not the list.
    if ("docs/index.html" in built) for (k = 1; k <= docspages; k++) {
      file = docspage[k]
      if (!(file in listed)) { printf "docs index: docs/index.html does not link %s\n", file; status = 1 }
      else if (listed[file] > 1) { printf "docs index: docs/index.html links %s %d times, want once\n", file, listed[file]; status = 1 }
    }
    # The most a page weighs: its HTML, each file it loads, a style sheet with every file the sheet names, and the
    # largest candidate of each picture. The budgets are the starting values of the SEO plan; one is raised only with
    # the owner'"'"'s yes.
    for (key in loads) {
      split(key, pair, SUBSEP)
      weigh(pair[1], pair[2])
      if (pair[2] ~ /\.css$/) for (inner in loads) {
        split(inner, sheet, SUBSEP)
        if (sheet[1] == pair[2]) weigh(pair[1], sheet[2])
      }
    }
    for (key in largest) {
      split(key, pair, SUBSEP)
      weigh(pair[1], largest[key])
    }
    for (k = 1; k <= files; k++) {
      file = order[k]
      if (file !~ /\.html$/) continue
      printf "page %s: %d bytes of HTML, %d with all it may load\n", file, size[file], size[file] + weight[file]
      if (size[file] > 150000) { printf "weight: %s has %d bytes of HTML, above the 150000 a page may have\n", file, size[file]; status = 1 }
      if (size[file] + weight[file] > 1500000) { printf "weight: %s may load %d bytes, above the 1500000 a page may weigh\n", file, size[file] + weight[file]; status = 1 }
    }
    pages = 0
    for (file in built) if (file ~ /\.html$/) pages++
    printf "checked %d built pages: %d links on the site, %d leaving it\n", pages, staying, leaving
    exit status
  }
' "$work/sizes" "$work/files" "$work/ids" "$work/docs-pages" "$work/links" || status=1
if ((status == 0)); then
  echo "site ok: $site"
else
  echo "site refused: $site"
fi
exit "$status"
