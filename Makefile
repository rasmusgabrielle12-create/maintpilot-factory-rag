PYTHON ?= python3
PIP ?= $(PYTHON) -m pip

.PHONY: help install setup seed ingest run-api run-web test check clean-runtime

help:
	@echo "MaintPilot development commands"
	@echo "  make install       Install Python dependencies"
	@echo "  make setup         Create .env, seed demo data, and build the RAG index"
	@echo "  make run-api       Start FastAPI on :8000"
	@echo "  make run-web       Start the user portal on :3000"
	@echo "  make test          Run the offline backend test suite"
	@echo "  make check         Run backend tests and frontend syntax checks"

install:
	$(PIP) install -r backend/requirements.txt

setup:
	@test -f .env || cp .env.example .env
	$(MAKE) seed
	$(MAKE) ingest

seed:
	cd backend && $(PYTHON) -m app.services.seed

ingest:
	cd backend && $(PYTHON) -m app.services.ingest --docs ../data/docs

run-api:
	cd backend && $(PYTHON) -m uvicorn app.main:app --reload --port 8000

run-web:
	cd frontend && npm run dev

test:
	cd backend && $(PYTHON) -m pytest -q

check: test
	cd frontend && npm run check

clean-runtime:
	@echo "Refusing to delete runtime data automatically. Remove data/factory.db and data/index manually if intended."
