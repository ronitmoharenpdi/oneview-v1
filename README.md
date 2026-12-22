# OneView v1

The original dashboard layout in the NP Digital Proto theme, opened directly by link. Separate from OneView v2
(repo `np-proto-traffic-analysis-tool`, opened through the portal).

- **No login, no admin panel, no portal.** Anyone with the address can open it.
- **All data comes from BigQuery** (`npd-mcp-intelligence`), read-only: the same Search Console data v2 uses, updated daily.
- **Screens:** Overview, Sections, Pages, Keywords, page and keyword details.

## Which websites it shows

The first page lists every website in BigQuery and nothing opens until one is picked. There is no login, so anyone
with the link can see all of them. To show fewer, set `SITES`, for example `SITES=angelone;qualys`.

## ProtoAI insights

ProtoAI is the only written analysis; there is no fixed template text. For a whole website it is written
automatically for the default dates and the first date change. For a section, filter, page or keyword, a saved
insight is shown if there is one, otherwise a "Generate insight" button. Whole-website insights saved by v2 are
reused; new ones are saved separately, and only by the hosted copy. Needs `GEMINI_API_KEY`.

## Settings (all optional)

| Name | Default | What it does |
|---|---|---|
| `SITES` | `all` | Websites to show |
| `GEMINI_API_KEY` | none | Lets ProtoAI write new insights |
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

## Deploy (its own Cloud Run service, v2 is not touched)

```
gcloud run deploy oneview-v1 --source . --region asia-south1 --project proto-ga4-mcp --service-account oneview-run@proto-ga4-mcp.iam.gserviceaccount.com --set-secrets "GEMINI_API_KEY=gemini-api-key:latest" --allow-unauthenticated --memory 2Gi --timeout 600 --cpu 1 --min-instances 0 --max-instances 2
```
