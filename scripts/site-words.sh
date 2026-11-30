#!/usr/bin/env bash
# Finds the words netatlas's public pages do not say (the maintainer's rule of 30 November 2026, kitecorp/netatlas#45):
# that netatlas costs nothing, in any of the ways of saying it below, in any case and inside a longer word too. It reads
# each path it is given: a folder whole, every file under it that grep counts as text, or one file. scripts/check-site.sh
# runs it on the built site and on the files the public pages are written from, so the pictures' SVG text, the sitemap
# and robots.txt are read as well as the pages. The fonts' licences under a folder's fonts/ are their makers' words, not
# netatlas's, and are not read; nor is a file grep counts as binary (a NUL byte), which holds no text a reader sees.
#
# It prints one line per hit, the file, under the folder or as given, its line and up to 40 characters each side of the
# words, a folder's files in sorted order, and exits 1; with no hit it prints nothing and exits 0; a path that is neither
# a folder nor a file, or a file it cannot read, exits 2.
set -euo pipefail
if (($# < 1)); then
  echo "usage: site-words.sh <folder or file> [<folder or file> ...]" >&2
  exit 2
fi

# The word in brackets, so that this file never holds it whole and a search of the repository for it stays empty. A
# hyphen or a space may join no and cost, and "costs you nothing" says what "costs nothing" says.
words='f[r]ee|no[- ]cost|no charge|gratis|costs (you )?nothing'

found=0
# <file to read>, <path to print for it>: one line per hit. -h leaves the file's name out, so on GNU grep and the Mac's
# alike each line grep prints starts with its line number and a colon, and the text after that colon is the quote.
# grep exits 1 when it finds nothing and 2 when it could not read the file, which must not pass as a clean read.
read_file() {
  local hits hit text code=0
  hits=$(grep -h -n -i -o -I -E ".{0,40}($words).{0,40}" -- "$1") || code=$?
  if ((code > 1)); then
    echo "site-words.sh: $2 cannot be read" >&2
    exit 2
  fi
  [[ -n $hits ]] || return 0
  while IFS= read -r hit; do
    text=${hit#*:}
    text=${text#"${text%%[![:space:]]*}"}
    printf 'words: %s line %s says "%s", which netatlas'"'"'s public pages do not say\n' "$2" "${hit%%:*}" "$text"
    found=1
  done <<<"$hits"
}

for path in "$@"; do
  if [[ -d $path ]]; then
    while IFS= read -r file; do
      case $file in fonts/*/LICENSE) continue ;; esac
      read_file "$path/$file" "$file"
    done < <(cd "$path" && find . -type f | sed 's|^\./||' | LC_ALL=C sort)
  elif [[ -f $path ]]; then
    read_file "$path" "$path"
  else
    echo "site-words.sh: $path is neither a folder nor a file" >&2
    exit 2
  fi
done
((found == 0)) || exit 1
