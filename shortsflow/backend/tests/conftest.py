import os

# Keep the suite hermetic: no ~67MB embedding-model download, no writes into the real storage folder.
os.environ.setdefault("SEARCH_EMBEDDINGS", "hash")
