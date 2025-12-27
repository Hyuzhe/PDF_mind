"""
Word Export Service - Back to Pandoc with improved math handling.
"""
import logging
import json
import base64
import subprocess
import os
import tempfile
import re
import io
from flask import Flask, request, send_file, jsonify

app = Flask(__name__)

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

DATA_URI_RE = re.compile(
    r'!\[([^\]]*)\]\(data:image/([a-zA-Z0-9.+-]+);base64,([^)]+)\)',
    re.I
)

def materialize_data_uri_images(md_text: str, tmpdir: str) -> str:
    idx = 0

    def repl(m):
        nonlocal idx
        alt = m.group(1)
        ext = m.group(2).lower()
        b64 = re.sub(r'\s+', '', m.group(3))

        if ext in ("jpeg", "jpg"):
            ext = "jpg"

        idx += 1
        fname = f"image-{idx}.{ext}"
        fpath = os.path.join(tmpdir, fname)

        try:
            with open(fpath, "wb") as f:
                f.write(base64.b64decode(b64))
            return f"![{alt}]({fname})"
        except Exception as e:
            logger.error(f"Failed to save image {fname}: {e}")
            return f"![{alt}](missing-image)"

    return DATA_URI_RE.sub(repl, md_text)

@app.route('/', methods=['POST'])
def handle_request():
    """Main handler for Cloud Run."""
    # Simple Authentication
    auth_token = os.environ.get('AUTH_TOKEN')
    if auth_token:
        auth_header = request.headers.get('Authorization')
        if not auth_header or not auth_header.startswith('Bearer ') or auth_header.split(' ')[1] != auth_token:
            return jsonify({"error": "Unauthorized"}), 401

    try:
        data = request.get_json(force=True, silent=True)
        if not data:
            try:
                data = json.loads(request.data)
            except:
                return jsonify({"error": "Invalid JSON"}), 400
    except Exception as e:
        return jsonify({"error": "Invalid JSON"}), 400

    # Check for pandoc version check action
    if data.get("action") == "pandoc_version":
        try:
            out = subprocess.check_output(["pandoc", "--version"], stderr=subprocess.STDOUT, timeout=10)
            return jsonify({"version": out.decode(errors="ignore")})
        except subprocess.CalledProcessError as e:
            return jsonify({"error": f"Pandoc version check failed: {e.output.decode()}"}), 500

    # Extract Markdown content
    md_text = ""
    filename = "output.docx"
    
    if "markdown_base64" in data:
        try:
            md_text = base64.b64decode(data["markdown_base64"]).decode("utf-8", errors="ignore")
        except Exception as e:
            return jsonify({"error": f"Invalid base64 markdown: {str(e)}"}), 400
    elif "markdown" in data:
        md_text = str(data["markdown"])
    
    filename = data.get("filename", filename)

    if not md_text.strip():
        return jsonify({"error": "Empty markdown content"}), 400

    # Process conversion
    with tempfile.TemporaryDirectory() as tmpdir:
        md_path = os.path.join(tmpdir, "input.md")
        docx_path = os.path.join(tmpdir, "output.docx")

        logger.info(f"Input Markdown length: {len(md_text)} chars")

        # Preprocess markdown
        try:
            # === STEP 1: Strip backticks around math formulas ===
            md_text = re.sub(r'`(\$[^\$`]+?\$)`', r'\1', md_text)
            
            # === STEP 2: Strip bold markers around formulas ===
            md_text = re.sub(r'\*\*(\$[^\$\n]+?\$)\*\*', r'\1', md_text)
            
            # === STEP 3: Protect math formulas with placeholders ===
            math_blocks = []
            math_inlines = []
            
            # Extract block math $$...$$
            # Use [N] format to avoid collision (e.g., PLACEHOLDER[1] won't match PLACEHOLDER[10])
            def store_block_math(m):
                tex = m.group(1).strip()
                math_blocks.append(tex)
                return f"MATHBLOCKPLACEHOLDER[{len(math_blocks) - 1}]END"
            md_text = re.sub(r'\$\$([\s\S]+?)\$\$', store_block_math, md_text)
            
            # Extract inline math $...$
            def store_inline_math(m):
                tex = m.group(1)
                math_inlines.append(tex)
                return f"MATHINLINEPLACEHOLDER[{len(math_inlines) - 1}]END"
            md_text = re.sub(r'\$([^\n$]+)\$', store_inline_math, md_text)
            
            logger.info(f"Extracted: {len(math_blocks)} block math, {len(math_inlines)} inline math")
            
            # === STEP 4: Convert * list markers to - markers ===
            md_text = re.sub(r'^(\s*)\*(\s+)', r'\1-\2', md_text, flags=re.MULTILINE)
            
            # === STEP 5: Ensure blank line before lists ===
            md_text = re.sub(r'([^\r\n])([ \t]*\r?\n)(\s*[-+]\s+)', r'\1\n\n\3', md_text)
            md_text = re.sub(r'([^\r\n])([ \t]*\r?\n)(\s*\d+\.\s+)', r'\1\n\n\3', md_text)
            
            # === STEP 6: Clean up ===
            md_text = re.sub(r'\n{3,}', '\n\n', md_text)
            
            # === STEP 7: Restore math formulas ===
            # IMPORTANT: Restore in reverse order to avoid placeholder collision
            # (e.g., replacing [1] before [10] would corrupt [10])
            for i in range(len(math_blocks) - 1, -1, -1):
                tex = math_blocks[i]
                md_text = md_text.replace(
                    f"MATHBLOCKPLACEHOLDER[{i}]END",
                    f"\n\n$$\n{tex}\n$$\n\n"
                )
            
            for i in range(len(math_inlines) - 1, -1, -1):
                tex = math_inlines[i]
                md_text = md_text.replace(
                    f"MATHINLINEPLACEHOLDER[{i}]END",
                    f"${tex}$"
                )
            
            # Final cleanup
            md_text = re.sub(r'\n{3,}', '\n\n', md_text)
            
        except Exception as e:
            logger.error(f"Markdown preprocessing failed: {e}")

        # Extract base64 images to files
        try:
            md_text = materialize_data_uri_images(md_text, tmpdir)
        except Exception as e:
            logger.error(f"Error processing images: {e}")
            return jsonify({"error": f"Error processing images: {str(e)}"}), 500

        # Write processed markdown to file
        with open(md_path, "w", encoding="utf-8") as f:
            f.write(md_text)
        
        # Get absolute path to the reference doc
        base_dir = os.path.dirname(os.path.abspath(__file__))
        reference_doc_path = os.path.join(base_dir, "custom-reference.docx")

        # Run Pandoc
        cmd = [
            "pandoc", 
            md_path, 
            "-f", "markdown+tex_math_dollars+raw_tex",
            "-o", docx_path,
            "--reference-doc", reference_doc_path,
            "--resource-path", tmpdir, 
            "--standalone"
        ]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                cwd=tmpdir,
                timeout=60
            )
            
            if proc.returncode != 0:
                logger.error(f"Pandoc failed: {proc.stderr}")
                return jsonify({
                    "error": "Pandoc conversion failed",
                    "details": proc.stderr or proc.stdout
                }), 500

            # Read the generated file
            with open(docx_path, "rb") as f:
                file_content = f.read()

            # Return file
            return send_file(
                io.BytesIO(file_content),
                mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                as_attachment=True,
                download_name=filename
            )

        except subprocess.TimeoutExpired:
            return jsonify({"error": "Conversion timed out"}), 504
        except Exception as e:
            logger.exception("Conversion error")
            return jsonify({"error": str(e)}), 500

@app.route('/health', methods=['GET'])
def health():
    return jsonify({"status": "ok"}), 200

if __name__ == "__main__":
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 8080)))
