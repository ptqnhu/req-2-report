# LoanMart Insights

Describe a report in plain English, and the app writes the SQL query and builds a formatted SSRS report (`.rdl`) you can upload to the report server.

The app never connects to a database. The AI writes queries from schema files (table and column names only, no data), and SSRS runs them on the report server.

## How it works

1. **Query:** pick a database and describe the report. Refine it by chatting or edit the SQL yourself.
2. **Columns:** check the columns the query returns.
3. **Template:** choose how the report looks.
4. **Title & filters:** name the report and add filters.
5. **Export:** download the `.rdl` and upload it in the SSRS web portal.

The **Knowledge** page holds what business terms and columns mean, which helps the AI write better queries.

## Getting started

You need Node.js 18.18+ and Claude Code signed in on the server's computer (run `claude`, then `/login`).

```bash
npm install
npm run dev     # opens on http://localhost:5173
npm test
```

For production: `npm run build`, then `npm start`.

Settings such as the port and AI model are optional and go in a `.env` file at the project root. See `server/src/lib/config.js`.

## Project layout

```
client/      React UI
server/      API, schema files, tests
shared/      Code used by both
knowledge/   Business notes for the AI (kept out of git)
```

## Security

- No database credentials. Data access is controlled by the SSRS data source.
- Only read-only `SELECT` queries are accepted.
- The AI receives the schema, the knowledge notes and what you type. Keep real data and secrets out of `knowledge/`.
