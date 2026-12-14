# Edge cases

A workspace without a root `package.json`, with one sub-folder per
case, for manual checks. Open it with the "Run Extension Edge Cases"
launch configuration.

| Folder | Case | Expected result |
| --- | --- | --- |
| `malformed` | Not valid JSON | Listed as a problem, "package ignored". |
| `wrong-scripts` | `scripts` is a string | The xpm action is listed, with a problem for `scripts`. |
| `wrong-actions` | `xpack.actions` is an array | The npm script is listed, with a problem for `xpack.actions`. |
| `wrong-configurations` | `xpack.buildConfigurations` is a string | The action is listed, with a problem for `xpack.buildConfigurations`. |
| `wrong-values` | An action is a number | No xpm actions, with a problem, "xpm actions ignored". |
| `wrong-substitution` | An action refers to an undefined property | All three actions are listed, with no problem; the tooltip of `undefined-property` shows the error, and running it fails. |
| `inherited` | Actions inherited from a hidden configuration | `Debug` and `Release` have the inherited actions; `Orphan` is invalid. |
| `unusual-names` | Empty, spaced, non-ASCII, and quoted configuration names | The empty name is invalid; the others run. |
| `with space's` | A folder name with a space and an apostrophe | The script and the actions run. |
| `a/b/c` | The default maximum search depth | Listed. |
| `a/b/c/d` | Deeper than `xpack.maxSearchDepthLevel` | Not listed, unless the setting is at least `4`. |
