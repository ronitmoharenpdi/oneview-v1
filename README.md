# OneView v1

The original dashboard layout in the NP Digital Proto theme, opened directly by link. Separate from OneView v2
(repo `np-proto-traffic-analysis-tool`, opened through the portal).

- **Opened from the NP Digital AI Portal** (it replaced OneView v2 there). On Cloud Run only people who come through the
  portal get in; opening the address directly shows "Access restricted". On a laptop (localhost) it is never locked.
- **Admin panel** (same as v2, and the same on/off list and admins, stored in `npd-mcp-intelligence.oneview`): the super
  admin and admins turn websites on/off and can open every website; only the super admin adds/removes admins. Everyone else
  sees only the websites that are on.
- **Search Console data comes from BigQuery** (`npd-mcp-intelligence`), read-only: the same data v2 uses, updated daily.
- **GA4 numbers are read live from GA4** for the chosen dates, so they match the GA4 reports. They include revenue and
  key events, and anyone with the link can see them.
- **Screens:** Overview, Sections, Pages, Keywords, page and keyword details, GA4.

## Which websites it shows

The first page lists the websites you may open and nothing opens until one is picked. Admins see every website (the
ones turned off are marked Hidden); everyone else sees only the websites turned on in Admin. `SITES` can still narrow
the list for everyone, for example `SITES=angelone;qualys`.

## ProtoAI insights

ProtoAI is the only written analysis; there is no fixed template text. For a whole website it is written
automatically for the default dates and the first date change. For a section, filter, page or keyword, a saved
insight is shown if there is one, otherwise a "Generate insight" button. Whole-website insights saved by v2 are
reused; new ones are saved separately, and only by the hosted copy. Whole-website insights use GA4
too when the website has it. Needs `GEMINI_API_KEY`.

## Settings (all optional)

| Name | Default | What it does |
|---|---|---|
| `SITES` | `all` | Websites to show |
| `GEMINI_API_KEY` | none | Lets ProtoAI write new insights |
| `KEY_FILE` | none | Laptop only: another `.env` file to read `GEMINI_API_KEY` from |
| `INSIGHT_DAILY` | `100` | Most new insights each running copy may write per day |
| `BQ_DAILY_GB` | `300` | Most data each running copy may read per day, a cost limit |
| `BQ_MAX_GB` | `25` | Most data one question may read |

## Run on a laptop

```
pip install -r requirements.txt
python app.py
```

Then open http://localhost:8070 (needs a Google login: `gcloud auth application-default login`).
To look at the screens with made-up data instead: `python tests/fake_server.py`, then http://localhost:8071.

## Deploy (its own Cloud Run service, opened from the portal)

```
gcloud run deploy oneview-v1 --source . --region asia-south1 --project proto-ga4-mcp --service-account oneview-run@proto-ga4-mcp.iam.gserviceaccount.com --set-secrets "AGENT_LAUNCH_SECRET=oneview-launch-secret:latest,GEMINI_API_KEY=gemini-api-key:latest,/logins/proto/ga4.json=ga4-login-proto:latest,/logins/social01/ga4.json=ga4-login-social01:latest,/logins/social03/ga4.json=ga4-login-social03:latest,/logins/social04/ga4.json=ga4-login-social04:latest,/logins/organic02/ga4.json=ga4-login-organic02:latest" --set-env-vars "LOGINS_DIR=/logins,AGENT_SLUG=traffic-analysis-tool,PORTAL_URL=https://npdi-proto.vercel.app,ACCESS_DATASET=npd-mcp-intelligence.oneview" --allow-unauthenticated --memory 2Gi --timeout 600 --cpu 1 --min-instances 0 --max-instances 2
```

Then the portal's `ONEVIEW_URL` points at this service. It will not start on Cloud Run without `AGENT_LAUNCH_SECRET`.
