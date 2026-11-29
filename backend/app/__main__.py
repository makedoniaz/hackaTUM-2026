"""Run the Cognitive Memory Engine backend (`python -m app [--debug]`)."""
import argparse
import os
import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="Cognitive Memory Engine backend server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--debug",
        action="store_true",
        help="Enable debug mode (opens the Chrome extension side panel console)",
    )
    args = parser.parse_args()
    if args.debug:
        os.environ["CME_DEBUG"] = "1"
    from .main import create_app

    uvicorn.run(create_app(preload_asr=True, debug=args.debug), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
