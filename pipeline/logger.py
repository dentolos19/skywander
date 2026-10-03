"""
Simple logging utility for Space Tekong pipeline scripts.
Writes to both console and a timestamped log file under pipeline/logs/.
"""
import logging
import os
from datetime import datetime


def get_logger(name: str) -> logging.Logger:
    """Returns a logger that writes to both console and pipeline/logs/<name>_<date>.log"""
    logs_dir = os.path.join(os.path.dirname(__file__), "logs")
    os.makedirs(logs_dir, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    log_file = os.path.join(logs_dir, f"{name}_{timestamp}.log")

    logger = logging.getLogger(name)
    logger.setLevel(logging.DEBUG)

    # Avoid adding duplicate handlers if get_logger is called more than once
    if logger.handlers:
        return logger

    # Console handler: INFO level
    console_handler = logging.StreamHandler()
    console_handler.setLevel(logging.INFO)
    console_formatter = logging.Formatter("[%(asctime)s] %(levelname)s %(message)s",
                                          datefmt="%H:%M:%S")
    console_handler.setFormatter(console_formatter)

    # File handler: DEBUG level (more verbose), with date prefix
    file_handler = logging.FileHandler(log_file, encoding="utf-8")
    file_handler.setLevel(logging.DEBUG)
    file_formatter = logging.Formatter("[%(asctime)s] %(levelname)s %(message)s",
                                       datefmt="%Y-%m-%d %H:%M:%S")
    file_handler.setFormatter(file_formatter)

    logger.addHandler(console_handler)
    logger.addHandler(file_handler)

    return logger
