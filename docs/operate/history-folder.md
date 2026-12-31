# Keeping history in a folder

An instance can keep its history in plain files instead of CouchDB and S3. The CLI binary
is then the whole app: no Docker and no database, for one person on one machine.

**This is new, and off unless you ask for it.** Keep the usual stack for history you
can't afford to lose.

```sh
claude-transcripts serve --storage folder
```

To make it this machine's setting, put `"storage": "folder"` in
`~/.config/claude-transcripts/app.json`. To record into it, register the hook with the
address `serve` prints:

```sh
claude-transcripts setup --webapi http://127.0.0.1:7650
```

Nothing starts `serve` for you yet, and while it is stopped nothing is recorded. The hook
says so, and `backfill` adopts the missed sessions afterwards.

## What is in it

By default the folder is `~/.local/share/claude-transcripts/history`. Set `CT_DATA_DIR` to
keep it elsewhere, on a local disk rather than a network share.

```
sessions/<session-id>/docs.ndjson             events, transcript chunks and the summary
sessions/<session-id>/transcript.jsonl        the transcript, byte for byte
sessions/<session-id>/git/<captured-at>.json  the repository's state at the start
index.db                                      an index, made from the files above
```

`docs.ndjson` holds one JSON doc per line, in the [shapes CouchDB stores](../reference/couchdb.md),
and is only ever added to. If two lines have the same `_id`, the last one counts.

`index.db` holds nothing of its own. If it is missing, damaged or from another version,
`serve` makes it again when it starts; a thousand sessions take a few seconds.

The files are not encrypted. They are readable only by your user account.

## Backup, restore, move

- **Back up** by copying `sessions/`. A copy taken while `serve` runs can end in half a
  line, which is dropped when it is read.
- **Restore** by stopping `serve`, putting session directories back, and starting it.
- **Move between a folder and CouchDB** with
  [`export` and `import`](migrations.md), in either direction. Nothing converts in place.

Don't edit the files while `serve` is running. Only one process can use a folder: a second
`serve` on it stops with an error.

## What is different

- Search needs a Meilisearch, so it is off unless `MEILI_HOST` names one.
- `/api/couch` answers 404, and there are no migrations to run.
- `install` still sets up the Docker stack, and `uninstall --purge` deletes the default
  folder but not one named with `CT_DATA_DIR`.
