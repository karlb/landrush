run-dev:
	FLASK_DEBUG=1 FLASK_APP=landrush uv run flask run -p 5001 --extra-files=landrush/schema.sql
