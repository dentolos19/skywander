"""Private S3 assets; the database is updated only after all uploads."""

import hashlib
import os
import time
from contextlib import closing

import boto3
from botocore.config import Config
from botocore.exceptions import (
    ClientError,
    ConnectionClosedError,
    ConnectTimeoutError,
    EndpointConnectionError,
    IncompleteReadError,
    ReadTimeoutError,
    ResponseStreamingError,
)
from inspect_fits import MAX_FITS_BYTES

CONTENT_TYPES = {
    ".fits": "application/fits",
    ".png": "image/png",
    ".json": "application/json",
    "": "text/plain",
}


def storage_client():
    endpoint = os.environ["AWS_ENDPOINT_URL_S3"]
    key = os.environ["AWS_ACCESS_KEY_ID"]
    secret = os.environ["AWS_SECRET_ACCESS_KEY"]
    if not endpoint.startswith(("http://127.0.0.1:", "http://localhost:")) and (
        key == "tekong" or secret == "tekong"
    ):
        raise ValueError("Production storage requires real AWS credentials")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=key,
        aws_secret_access_key=secret,
        region_name=os.environ.get("AWS_REGION", "us-east-1"),
        config=Config(
            s3={"addressing_style": "path"},
            signature_version="s3v4",
            connect_timeout=15,
            read_timeout=120,
            retries={"total_max_attempts": 1, "mode": "standard"},
        ),
    )


def retry_storage(operation):
    for attempt in range(3):
        try:
            return operation()
        except (
            ClientError,
            ConnectionClosedError,
            EndpointConnectionError,
            ReadTimeoutError,
            ResponseStreamingError,
            IncompleteReadError,
            ConnectTimeoutError,
        ) as error:
            status = (
                error.response["ResponseMetadata"]["HTTPStatusCode"]
                if isinstance(error, ClientError)
                else None
            )
            if attempt == 2 or (status is not None and status < 500 and status != 429):
                raise
            time.sleep(2**attempt)


def upload_file(client, path, key):
    def upload():
        with open(path, "rb") as file:
            client.put_object(
                Bucket="main" if key.startswith("sky/") else "atlas",
                Key=key,
                Body=file,
                ContentType=CONTENT_TYPES[path.suffix],
            )

    retry_storage(upload)


def upload_tile(client, path, version):
    """Immutable shared tiles can be reused across daily snapshot manifests."""
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    key = f"{version}/tiles/{digest}.png"
    try:
        response = retry_storage(lambda: client.head_object(Bucket="atlas", Key=key))
        if response["ContentLength"] != path.stat().st_size:
            raise ValueError("Shared tile size mismatch")
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        upload_file(client, path, key)
    return key


def download_reference(client, key, path):
    def download():
        bucket = "main" if key.startswith("sky/") else "atlas"
        response = client.get_object(Bucket=bucket, Key=key)
        with closing(response["Body"]) as body, path.open("wb") as file:
            total = 0
            for chunk in body.iter_chunks(1 << 20):
                total += len(chunk)
                if total > MAX_FITS_BYTES:
                    raise ValueError("Stored reference exceeds the FITS size limit")
                file.write(chunk)

    retry_storage(download)


def publish_products(client, product, wavelength, paths):
    prefix = f"sky/{product['observed_at'].date().isoformat()}/{product['id']}/{wavelength['id']}"
    keys = {}
    for kind, path in paths.items():
        key = f"{prefix}/{path.name}"
        upload_file(client, path, key)
        keys[kind] = key
    return keys
