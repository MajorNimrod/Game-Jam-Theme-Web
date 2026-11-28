FROM python:3.12-slim

WORKDIR /app

# Install dependencies first so Docker can cache this layer;
# it only re-runs when requirements.txt changes.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# --debug turns on auto-reload: save a .py file and the server restarts.
CMD ["flask", "--app", "app", "run", "--host", "0.0.0.0", "--port", "5000", "--debug"]
