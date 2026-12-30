# Knitpicker

An ugly sweater that nags stores until you get your refund. Built for Fly.io Hack-mas 2026.

You tell it what went wrong in your own words. It reads the note, works out your return deadline, asks for the one fact a support agent would bounce you for, and writes a letter that can be answered in a single reply. Paste the store's answer and it tells you whether that was a yes, a no, a request or a stall, then writes the comeback. The sweater's hem unravels as your deadline gets closer. Every win sews on a pom-pom.

The letters follow customer support habits: one request, all the facts, a date to answer by, and no reason to write back for details.

## How it uses Sprites

- **A home that remembers.** Each visitor's cases are files on the Sprite's disk. The Sprite can sleep, and a request wakes it with everything in place.
- **A brain without a key.** Reading and rewriting go through the OpenRouter Sprites connector. The app finds it with `GET http://sprite.internal/v1/gateway/list` and sends no credential, because the gateway adds it.
- **Works when the brain is out.** If the connector is missing, fails or reaches its daily limit, plain rules take over.

## What the model may not do

- Dates, deadlines and the follow-up schedule (3, 4 and 5 days) are code, not model output.
- An order number, price or return window is dropped if it does not appear in your note.
- A letter is thrown away if it contains a number that cannot be traced to your case, the store's reply or a calculated date. You get the rule-based letter instead.
- It never sends anything. You copy the letter and send it yourself.

## Run it

Needs Node 20 or later. There is nothing to install.

```sh
node server.js      # http://localhost:8080
node --test test.js
```

On a Sprite:

```sh
git clone https://github.com/avyproject/knitpicker && cd knitpicker
sprite-env service register http --port 8080 --protocol http -- sh -c "cd $PWD && exec node server.js"
```

Then add an OpenRouter connector in the Fly.io dashboard (paste your key there, never here), allow this Sprite to use it, and make the Sprite's URL public.

| Setting | Default | Purpose |
|---|---|---|
| `MODEL` | `openrouter/free` | Model name sent to the connector |
| `DAILY_CALLS` / `VISITOR_CALLS` | 45 / 12 | Model calls per day, in total and per visitor |
| `DATA_DIR` | `./data` | Where cases are stored |

## Privacy

Cases are tied to a random cookie, and other visitors cannot see them. They can be deleted one by one, and are removed after 30 days without use. When the connector is on, your note and the store's reply are sent to a model through OpenRouter. Leave out card numbers and passwords.

## Made with AI

The code, art and text were written with Claude. The idea draws on real customer support experience. The stores in the examples are made up.
