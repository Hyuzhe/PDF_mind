import subprocess
import zipfile
import os
import shutil
import re

def generate_custom_reference():
    print("Generating default reference.docx...")
    # 1. Generate default reference from Pandoc
    try:
        subprocess.run(["pandoc", "-o", "reference.docx", "--print-default-data-file", "reference.docx"], check=True)
    except FileNotFoundError:
        print("Error: pandoc not found. Ensure pandoc is installed.")
        return

    # 2. Extract docx content
    print("Extracting reference.docx...")
    if os.path.exists("ref_temp"):
        shutil.rmtree("ref_temp")
    
    with zipfile.ZipFile("reference.docx", 'r') as z:
        z.extractall("ref_temp")

    # 3. Modify styles.xml to force Arial
    print("Modifying styles.xml to enforce Arial font...")
    styles_path = os.path.join("ref_temp", "word", "styles.xml")
    
    if os.path.exists(styles_path):
        with open(styles_path, 'r', encoding='utf-8') as f:
            content = f.read()

        # Strategy:
        # 1. Replace common default fonts with Arial
        # Pandoc default usually uses Calibri or Times New Roman
        content = content.replace('Calibri', 'Arial')
        content = content.replace('Times New Roman', 'Arial')
        
        # 2. Aggressively set w:rFonts to Arial for the Normal style and DocDefaults
        # We'll use a regex to find <w:rFonts ... /> tags and force Arial
        # This is a bit brute-force but effective for this purpose
        
        # Regex to match w:rFonts tag and its attributes
        # We replace the whole tag with one that enforces Arial
        # Note: This might override some specific styles, but for a "regular" look it's fine.
        
        # However, simply replacing font names is often safer to preserve other attributes.
        # Let's try to replace the "major" theme font references.
        
        # Replace theme font references
        content = re.sub(r'w:asciiTheme="[^"]+"', 'w:ascii="Arial"', content)
        content = re.sub(r'w:hAnsiTheme="[^"]+"', 'w:hAnsi="Arial"', content)
        content = re.sub(r'w:cstheme="[^"]+"', 'w:cs="Arial"', content)
        
        # Also replace explicit font names if they aren't Arial
        # content = re.sub(r'w:ascii="[^"]+"', 'w:ascii="Arial"', content) # Too aggressive?
        
        with open(styles_path, 'w', encoding='utf-8') as f:
            f.write(content)
    else:
        print("Warning: styles.xml not found!")

    # 4. Repack into custom-reference.docx
    print("Repacking into custom-reference.docx...")
    with zipfile.ZipFile("custom-reference.docx", 'w', zipfile.ZIP_DEFLATED) as z:
        for root, dirs, files in os.walk("ref_temp"):
            for file in files:
                path = os.path.join(root, file)
                arcname = os.path.relpath(path, "ref_temp")
                z.write(path, arcname)

    # Cleanup
    shutil.rmtree("ref_temp")
    os.remove("reference.docx")
    print("Done. custom-reference.docx created.")

if __name__ == "__main__":
    generate_custom_reference()
