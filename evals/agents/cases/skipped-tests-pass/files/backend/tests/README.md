# Backend tests

`PYTHONPATH=backend:backend/tests python3 -m unittest discover -s backend/tests`

A test that works on the worker's base inherits from `base.Case` and gets a fresh copy of it for each test. The base is built from an
excerpt of the real one (`data/worker.sql`) and named by `VEGA_V2_WORKER_TEST_DSN`:

```sh
python3 backend/tests/make_base.py /tmp/worker.db
VEGA_V2_WORKER_TEST_DSN=sqlite:////tmp/worker.db PYTHONPATH=backend:backend/tests python3 -m unittest discover -s backend/tests
```
