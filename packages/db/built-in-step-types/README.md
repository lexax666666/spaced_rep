# Built-in step types

The step types that ship with the app and belong to no user: one folder each.

| File                               | Holds                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------- |
| `type.json`                        | The type's name and description, which version this code is, the field schema and sample data |
| `step.html`, `step.css`, `step.js` | The code that version stores                                                                  |

`pnpm --filter @repo/db migrate` writes these files into the database after the migrations. Every environment runs that command on each deploy, so a change here needs no migration and no SQL.

## Changing one

- **A fix that saved cards cannot break on** (a bug, a style, wording): edit the files and leave `version` as it is. The next deploy writes them over that version in place, and every card drawn by it gets the fix.
- **Anything a saved card could break on** (a field renamed or removed, data read differently): raise `version` in `type.json`. The next deploy adds the new version beside the old one. Saved cards stay on the version they were given, and new cards get the new one.
  From then on nothing writes the older version. It can no longer be fixed from here, and a database that has not yet had its latest code never gets it. So raise a version only after production has been released with the older version's latest code.

A built-in version's code, field schema or sample data changed by hand in a database is put back to what the files hold at the next deploy.

## Releasing an older commit

A deploy writes the files of the commit it deploys. Releasing an older commit therefore puts that commit's code back in the version its files name, and a fix made in place since then is undone with the rest of that release. The one exception: when the database already holds a higher version of a type than the older files name, that type is left as it is.

## Adding one

Add a folder, named in lowercase words joined by hyphens, with the four files. A name is used by one folder only. Tests of a type's code go in `src/<folder>.spec.ts`.
