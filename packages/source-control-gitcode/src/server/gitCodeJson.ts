import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import * as Schema from "effect/Schema";

const text = Schema.optional(Schema.NullOr(Schema.String));
const count = Schema.optional(Schema.NullOr(Schema.Union([Schema.Number, Schema.String])));
export const actor = Schema.Struct({
  login: TrimmedNonEmptyString,
  name: text,
  avatar_url: text,
});
const ref = Schema.Struct({
  ref: TrimmedNonEmptyString,
  sha: text,
  repo: Schema.optional(Schema.NullOr(Schema.Struct({ full_name: text }))),
});
export const pull = Schema.Struct({
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  title: TrimmedNonEmptyString,
  state: Schema.Literals(["open", "closed", "merged", "locked"]),
  created_at: Schema.String,
  updated_at: Schema.String,
  closed_at: text,
  merged_at: text,
  draft: Schema.optional(Schema.Boolean),
  body: text,
  user: Schema.optional(Schema.NullOr(actor)),
  head: ref,
  base: ref,
  added_lines: count,
  removed_lines: count,
  changed_files: count,
  assignees: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Union([actor, TrimmedNonEmptyString]))),
  ),
  labels: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: TrimmedNonEmptyString,
          color: text,
        }),
      ),
    ),
  ),
});
export const pulls = Schema.Array(pull);
export const repository = Schema.Struct({ default_branch: text });
export const files = Schema.Array(
  Schema.Struct({
    filename: TrimmedNonEmptyString,
    additions: count,
    deletions: count,
    patch: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          old_path: text,
          new_path: text,
          diff: text,
          new_file: Schema.optional(Schema.Boolean),
          renamed_file: Schema.optional(Schema.Boolean),
          deleted_file: Schema.optional(Schema.Boolean),
          too_large: Schema.optional(Schema.Boolean),
        }),
      ),
    ),
  }),
);
export const comments = Schema.Array(
  Schema.Struct({
    id: Schema.Union([Schema.Number, Schema.String]),
    body: Schema.String,
    user: Schema.optional(Schema.NullOr(actor)),
    created_at: Schema.String,
    updated_at: text,
  }),
);

export function renderFile(file: (typeof files.Type)[number]) {
  const patch = file.patch;
  const oldPath = patch?.old_path || file.filename;
  const newPath = patch?.new_path || file.filename;
  const from = quoteGitPatchPath(`a/${oldPath}`);
  const to = quoteGitPatchPath(`b/${newPath}`);
  const diff = patch?.diff?.replace(/\n$/u, "") ?? "";
  return [
    `diff --git ${from} ${to}`,
    ...(patch?.renamed_file
      ? [`rename from ${quoteGitPatchPath(oldPath)}`, `rename to ${quoteGitPatchPath(newPath)}`]
      : []),
    `--- ${patch?.new_file ? "/dev/null" : from}`,
    `+++ ${patch?.deleted_file ? "/dev/null" : to}`,
    diff,
    "",
  ].join("\n");
}
