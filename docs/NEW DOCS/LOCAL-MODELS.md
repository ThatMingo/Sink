# Sink — Local models

How Server Stats shows what the user's own model servers are doing. How harnesses reach models is in `PROVIDERS.md`. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Local model servers

- A local model server is an own server in Settings → Providers (see `PROVIDERS.md`). `PROVIDERS.md` says how harnesses use it, its status, its models and its key.
- Each own server has **Server Stats**, On or Off. It is Off for a new server. The switch is on the server's card in Settings → Providers, and only there. Turning it Off keeps the two addresses below. Only servers with Server Stats On show in Server Stats, and Sink asks a server for numbers only while its Server Stats is On.
- While Server Stats is On, the server's card also has two optional addresses:
  - **Numbers:** where the server's numbers are. Left empty, Sink asks the standard address: the server's address with `/metrics` (without `/v1`).
  - **Dashboard:** the server's own dashboard, for **Open dashboard**.
- **Numbers key** (owner, 2026-12-27) says which key goes along when the numbers come from another port of the server's computer: the model a server such as llama-swap has loaded, or a numbers address the user typed.
  - **None:** no key. This is how every server starts.
  - **This server's key:** the key on the card goes to that port too.
  - **Its own key:** another key, kept only for the numbers.
  - The row shows only on the card of a server with such numbers. A key goes only to the server's own computer, reached the same way (`http` or `https`), and never along a redirect.
  - A new server address sets it back to **None**. The settings file holds neither the choice nor the key, and a file never makes Sink send a key to one more place.
- Sink reads numbers only from these addresses:
  - The numbers address, in the Prometheus text format (the common `/metrics` many servers offer) or as JSON. Sink asks for Prometheus text first, the way Prometheus does, and tells which it got from the answer.
  - Ollama's list of loaded models (`/api/ps`), asked at the server's own address. Its fields start with `ps.`, such as `ps.models.0.name`.
  - The address of a server Sink knows (see "Ready-made rows"), such as oMLX's `/api/status`: only while the user typed no numbers address and the standard one isn't offered. Its answer counts only when it is that server's.
  - The model that llama-swap has loaded now: llama-swap starts each model as a server of its own, often at its own port. While the user typed no numbers address, Sink reads llama-swap's list of running models (`/running`) and asks the loaded model at its own address, so the numbers follow every switch by themselves. The computer's numbers from llama-swap stay with them.
- Sink never asks a model through llama-swap (`/upstream`): that loads a model that isn't loaded, and counts as use, so a model would never unload while Server Stats is open. It asks only a model that is ready, only on the computer of the server's address, and sends it a key only when the user chose a **Numbers key**.
- **Model** shows which model llama-swap has loaded, or **None loaded**. With several loaded at once, the numbers are the first one's by name that reports any.
- A loaded model that doesn't answer Sink says so in Server Stats, with what to change: the model's own server has to accept other computers.
- A JSON field's name is its path, such as `gpu.busy_percent`. A Prometheus number's name is its metric name, with its labels when it has them, such as `requests_running{model="qwen"}`. A metric with labels also gives its total under its plain name. Histogram buckets are left out.
- Sink sends the server's key only to the server's own address (the same computer and port), unless the user chose **Numbers key**. No key ever goes to a numbers address on another computer. When a port refuses, Server Stats says to set or check **Numbers key**.
- Sink tells apart a server that isn't running, a server that needs a key or refuses it, and a server that answers but reports no numbers, and says which in plain words.
- A server that runs but whose numbers address gives no numbers shows the numbers it has, with a plain note on what is missing and why.

## Server Stats

- The Server Stats Panel shows live numbers from the own servers with Server Stats On in Settings → Providers.
- The Server Stats Panel is drawn natively, with no web engine, Graphs included.
- The Panel shows one local model server at a time.
- The Panel has a server picker. The server picker lists **Auto** and every server with Server Stats On, each with its state: running, not running, key needed, or no numbers.
- **Auto** is the default. **Auto** shows a server that is working on a request. While none works, it shows one that runs with a model loaded, and only then one without a model.
- Between servers that do the same, **Auto** shows the one that comes first in Settings → Providers.
- **Auto** stays with the server it shows, also while that one is quiet, so servers that work at once or in turns never make it jump back and forth. It moves on when that server has done nothing for 5 minutes while another works, or when it has been off (not running, or no model loaded) for about 10 seconds.
- A server that doesn't report its running requests (Ollama, and servers Sink doesn't know) never counts as working for **Auto**, only as running. Choose it in the server picker.
- While no server runs, **Auto** says that none of the servers is running.
- While no server has Server Stats On, the Panel says so and opens Settings → Providers.
- Choosing a server in the server picker shows that server until the user chooses **Auto** again.
- A server that isn't running shows as not running, with no error. A server that needs a key, or reports no numbers, says so with the reason.
- Server Stats asks only the server it shows for numbers, and only while the Server Stats Panel is shown in full.
- While **Auto** is chosen and the Server Stats Panel is shown in full, Server Stats also checks which servers are running.
- After a failed request, Server Stats waits longer before asking again.
- While the Server Stats Module is Off, Server Stats sends no requests, apart from Settings → Server Stats while it is shown.
- Server Stats shows only numbers that the server reports. Sink measures nothing itself.
- A number that the server doesn't report shows as **not available**, never as zero.
- A number that covers the whole server never shows as one session's number.
- Sink saves no history of the numbers.
- **Open dashboard** opens the server's own dashboard in the default browser. **Open dashboard** shows only for a server with a dashboard address. It is an icon, with its name as the tooltip.

## Rows

- The Panel shows the server as rows. Each row shows one main value: a number, or text such as the loaded model's name.
- Each row has six parts:
  - **Name:** what the user sees, such as RAM.
  - **Value:** which field the server reports, such as `current_bytes`. A value can also be one field divided by another field, shown as a percentage.
  - **Extra values:** up to two more values shown after the main value, each with its own field and format.
  - **Format:** how the value is shown, one of **Num.** (a plain number), **MB**, **GB**, **Tok** (tokens), **Tok/s** (tokens per second), **%**, **0–1 as %** (a share such as 0.4, shown as 40%), **Time** (seconds shown as 45s, 2m 05s or 1h 03m) or **Text**.
  - **Style:** **Number**, **Bar**, **Gauge**, **Graph** or **Activity**.
  - **%** and **0–1 as %** show a value's share of the row's maximum under **Scale** (owner, 2026-12-28), as **Divide by another field** does with that field. A value that is a percentage already, such as GPU use, stays as it is. An amount such as bytes with no known total shows as the amount, and Settings says that a total is missing. An extra value uses the row's maximum when both count the same thing, such as bytes.
  - **Scale:** the range of a Bar, Gauge or Graph: a maximum, from a field or a fixed number, and a marker, from a field.
- A row can show its text value in place of its name, with a color for each text, such as green for generating.
- A Bar, Gauge or Graph shows amber once its value passes its marker, and red at its maximum. Without a marker or a maximum, it keeps its normal color.
- **Activity** shows what the server is doing now, like a model server's dashboard. The row's value holds a state text, such as generating. The user adds the states the row knows. Each state has its own words, color and sign (a dot, a pulsing dot or a spinner), an optional progress bar (one field done of another field, with its percentage), and up to four values, each with a field, a format and words before and after it. A value the server doesn't report at that moment is left out. A new Activity row has no states.
- While Reduce motion is on, the Activity signs stand still.
- A Graph shows the last 5 minutes. A Graph keeps recent values in memory only while the Server Stats Panel is shown in full.
- Rows belong to a server. Each server with Server Stats On has its own rows. A new server starts with ready-made rows when Sink knows it, else with none. Turning Server Stats Off keeps the server's rows; removing the server removes them.
- While the harness reports that a chat on the server's models is compacting, a line above the rows says so and names the chat. A chat is on the server when its model is that provider's, or another provider's at the same computer and port.
- Rows are edited in Settings → Server Stats: add, edit, remove, show, hide and reorder.
- Settings → Server Stats names the own servers with Server Stats Off in one line, with a link to Settings → Providers. While every server is Off, or there is none, it says so with a button to Settings → Providers.
- When the chosen server shows no numbers, Settings → Server Stats says the whole reason, with a button to Settings → Providers, where its addresses are.
- Settings → Server Stats shows the rows of one server at a time. A picker chooses the server, from the servers with Server Stats On.
- Settings → Server Stats shows a live preview of the whole Server Stats Panel, with every shown row, exactly as the Panel shows it. The preview stays in view while rows are edited.
- Every change to a row shows in the preview at once.
- Clicking a row in the preview chooses that row for editing.
- Dragging a row in the preview reorders the rows.
- **Add row** sits at the end of the preview's rows.
- Hidden rows don't show in the preview. Each hidden row shows by name under the preview. Clicking a hidden row's name shows the row again.
- **Hide row** and **Remove row** act on the chosen row.
- The chosen row's six parts show next to the preview. **Style** shows the five styles drawn with the row's current value. For an Activity row, the Activity states show in place of Extra values, Format, Scale and Text.
- While no row is chosen, everything the server reports now shows next to the preview as a list to tick, with a search: each number by a readable name, with the server's own description and its live value. A tick adds a row for it, with a fitting format. Taking the tick away removes the row, or hides it when the user has changed it. **All numbers** goes back from a chosen row to the list.
- A number with several samples, such as one for each graphics card, shows each of them, and all together where a sum makes sense.
- **Value**, each extra value and every other field box search while the user types (owner, 2026-12-27): the list shows the fields whose name, plain words or description hold what is typed, each with its current value. A click or Enter takes one. A half-typed name never becomes the row's field: leaving the box puts the old field back. A name that finds nothing can still be used as typed, for a field the server reports only now and then. **Fields** lists them all.
- A part without a field yet, such as a new extra value, shows nothing in the row and isn't saved. It never keeps the rest of the row from saving.
- Every choice and every remove button stays in view at every window width: choices that don't fit go on to a next line, and in a narrow window the preview is above the row's parts.
- Settings → Server Stats asks the servers with Server Stats On only while Settings → Server Stats is shown, and only the chosen one.
- While the chosen server isn't running, Settings → Server Stats says so, and the preview shows the rows without values.
- A row whose field the server doesn't report shows as **not available** in the preview and in the Panel.
- Settings → Server Stats has no **Restore defaults**. **Add ready-made rows** next to **Add row** brings back the ones that are missing and changes nothing else.
- Export and Import (Settings → General) carry each server's rows inside that provider. Import matches them to a provider by name.

## Ready-made rows

- Sink keeps a list of model servers it knows: oMLX, Strata, Basalt (also Basalt-Ada), llama-swap, llama.cpp, vLLM, SGLang and Ollama. The list holds only data: each server's rows, and where its numbers are when they aren't at the standard address. For a server that tells more in JSON at the same address, such as Strata, it also names the part Sink reads there too.
- Strata also starts with an **Activity** row: while Strata reads the prompt, how many of its tokens are read, its size and the reading speed; while it writes, the tokens written so far and the speed. It is about the request Strata works on now, not a whole turn. With several requests at once, Strata gives the newest one's.
- Sink tells which server it is from the numbers it reports, never from its name or address.
- A known server starts with rows such as speed, requests and memory. Only what the server reports gets a row, and each of several graphics cards gets its own.
- Ready-made rows are only a start: the user changes, hides, removes, reorders and adds rows as with any other. From the first change on, the server's rows are the user's own, and Sink never changes them.
- A server Sink doesn't know starts empty. The user ticks its numbers.
