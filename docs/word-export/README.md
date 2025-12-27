# Word Export Service

A containerized microservice for converting Markdown to Word documents (.docx) with proper support for:

- LaTeX math formulas (via Pandoc `tex_math_dollars`)
- Embedded images (base64 data URIs)
- Markdown lists and formatting

## Deployment

### Google Cloud Run (Recommended)

```bash
gcloud run deploy word-export \
  --source . \
  --region us-central1 \
  --allow-unauthenticated
```

### Environment Variables

| Variable     | Description                         | Required |
| ------------ | ----------------------------------- | -------- |
| `AUTH_TOKEN` | Bearer token for API authentication | Optional |
| `PORT`       | Server port (default: 8080)         | No       |

## API

### POST /

Convert Markdown to Word document.

**Request Body:**

```json
{
  "markdown": "# Hello World\n\nThis is a test with $E=mc^2$",
  "filename": "output.docx"
}
```

Or with base64 encoded markdown:

```json
{
  "markdown_base64": "IyBIZWxsbyBXb3JsZA==",
  "filename": "output.docx"
}
```

**Response:** Binary `.docx` file

### GET /health

Health check endpoint.

## Local Development

```bash
# Install dependencies
pip install -r requirements.txt

# Run locally
python main.py
```

## Tech Stack

- **Runtime**: Python 3.11
- **Framework**: Flask + Gunicorn
- **Converter**: Pandoc 3.2
