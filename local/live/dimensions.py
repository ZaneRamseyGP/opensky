"""Shared geometry for OCR of a live stream and a fresh point verification."""
def text_size(width,height):
    scale = min(2,2048/width,(64 if height<=64 else 1024)/height)
    return tuple(max(4,2*round(d*scale/2)) for d in (width,height))
