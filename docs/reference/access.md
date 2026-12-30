# Access

Telemetry declares only read methods (`status` and `friction_summary`) and zero external write actions.

## Access levels

| Level | `status` | `friction_summary` |
|---|---|---|
| `all` | allow | allow |
| `ask-changes` | allow | allow |
| `read-only` | allow | allow |

Explicit OpenCode `ask` and `deny` permission rules always take precedence over generated rules. `report_friction` uses
its own permission name (`report_friction`) so a host policy can deny it per agent or per workspace when desired.
