# OneView v1

The original dashboard layout in the NP Digital Proto theme, opened directly by link. Separate from OneView v2
(repo `np-proto-traffic-analysis-tool`, opened through the portal).

- **No login, no admin panel, no portal.** Anyone with the address can open it.
- **All data comes from BigQuery** (`npd-mcp-intelligence`), read-only: the same Search Console data v2 uses, updated daily.
- **Screens:** Overview, Sections, Pages, Keywords, page and keyword details, Setup (saved in the visitor's browser only).

## Which websites it shows

Because there is no login, it only shows websites whose address or name contains a word in `SITES`
(default `angelone;qualys`). `SITES=all` shows every website in BigQuery to anyone with the link.

## Settings (all optional)

| Name | Default | What it does |
|---|---|---|
| `SITES` | `angelone;qualys` | Websites to show |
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
gcloud run deploy oneview-v1 --source . --region asia-south1 --project proto-ga4-mcp --service-account oneview-run@proto-ga4-mcp.iam.gserviceaccount.com --allow-unauthenticated --memory 2Gi --timeout 600 --cpu 1 --min-instances 0 --max-instances 2
```
