# Apply Window

82% of the 1.41M applications in the hirist MCP dataset (Aug 2014 to Dec 2026) never got a recruiter action. Apply Window tells a techie
which jobs to apply to today, which to skip, and why, using only real hirist data through the MCP.

## Panels

| Panel | What it answers |
|---|---|
| Apply Window | Your 5 jobs for today: fit, an estimated shortlist rate from what the posting and company actually did, real salary band. Plus the ones to skip and why. |
| Your Edge | Against a job's actual applicants: where you rank, what makes you rare, what you lack. |
| Ghost Index | Companies ranked by whether they respond to applicants at all. |
| Career GPS | People who were where you are: where they went next, how long it took, what they earn now. |
| Skill Radar | Demand trend for each of your skills, and the one skill that opens the most extra jobs. |

## How it uses the hirist MCP

The page talks to `https://www.hirist.com/hiristTechground/mcp` directly from the browser
(JSON-RPC over Streamable HTTP, `mcp.js`, no SDK, no backend). Tools used:
`run_sql`, `get_candidate`, `match_jobs_to_candidate`, `match_candidates_to_job`, `get_job`,
`skill_market_insights`.

Your typed profile is matched to its closest real candidate (the "data twin") so candidate-based
tools work for anyone. Every number on the page is computed live; nothing is cached or invented.
No LLM in the request path.

## Run

    python3 -m http.server 8765
    # open http://localhost:8765 and paste your hirist key

The key stays in the tab's memory only: no storage, no cookie, a reload wipes it.
People and company names in the data are fictional; jobs, skills, salaries and outcomes are real.
