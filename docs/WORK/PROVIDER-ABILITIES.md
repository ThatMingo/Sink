# Can Sink read "thinks" and "sees images" from the providers?

Looked into on 2026-12-23, asked by the owner. **Built on 2026-12-25** as M6 step 3; how it works now is in PROVIDERS.md, and what differs from this report is at the end. When this was written, the user ticked both per model in Settings → Models (PROVIDERS.md "What a model can do"), and Sink read only sizes from a provider's model list.

## Answer

Yes for some providers, from the model list Sink already asks for, with no extra requests. It would cover OpenRouter fully, Google's own format for thinking only, and llama-swap when it fills the fields. By their docs and source, NVIDIA, LiteLLM and oMLX don't say it. So the cloud rows and the ticks must stay.

## What each provider says in its standard model list

| Provider | Thinks | Levels | Sees images | Checked how |
|---|---|---|---|---|
| OpenRouter | `reasoning` object, `supported_parameters` | `reasoning.supported_efforts`, `mandatory` | `architecture.input_modalities` | Its docs ([models](https://openrouter.ai/docs/guides/overview/models), [reasoning](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)); not tried live |
| Google, own format | `thinking` (yes or no) | no | no | [Its docs](https://ai.google.dev/api/models); not tried live |
| Google, OpenAI format | nothing documented | nothing documented | nothing documented | [Its docs](https://ai.google.dev/gemini-api/docs/openai); not tried live |
| NVIDIA | no | no | no | A third-party copy of its API description ([apis.io](https://apis.io/apis/nvidia-nim/nvidia-nim-models-api/)); not tried live |
| Anthropic's format | `capabilities.thinking` | `capabilities.effort` | `capabilities.image_input` | [Its docs](https://platform.claude.com/docs/en/api/models-list.md) |
| LiteLLM | no | no | no | Its source on GitHub (main, 2026-12-23): the list has sizes, kind and endpoints only. Its own page `/model/info` has more, but is LiteLLM's alone |
| oMLX | no | no | no | Its source on GitHub (main, 2026-12-23): the list has `model_type` and `max_model_len`. Its own status page has levels, but is oMLX's alone |
| llama-swap (PC Strata) | same fields as OpenRouter and Anthropic | same | same | Its source on GitHub (main, 2026-12-23): filled from its settings file, or from what it finds out about the server behind it |

On 2026-12-21 the owner's three servers gave none of these fields (`docs/WORK/local-models/`, "On purpose or real blocker", live checks): LiteLLM 1.114.2, oMLX 0.8.7 and llama-swap v285. For llama-swap a newer version or a line in its settings file may change that; not tried.

## Standard or special?

There is no official standard for this in the OpenAI format. There are published shapes that more than one program uses: Anthropic's `capabilities`, and OpenRouter's fields, which llama-swap copies on purpose. Sink would read a field wherever it appears, never by the provider's name or address, as it already does for context sizes. Google's `thinking` is a field of its own published format, which Sink already speaks. Servers' own extra pages (`/model/info`, oMLX's status page) stay unread, by the owner's rule.

## The rules it would need

1. **The user's tick always wins.** The provider's answer counts only where the user left Not set.
2. **Nothing said means Not set,** as today. Missing is never read as No.
3. **A provider's No never refuses a picture.** Refusing before sending stays for the user's own No, so a wrong list can't block a message in Sink.
4. **The page shows where it comes from:** "Yes, reported by OpenRouter", as the numbers do.
5. **Levels** only where the provider lists them. Off only where it says thinking can be turned off.

If a provider says it wrong: a wrong Yes gives a level slider or lets a picture through, and the provider then answers with its own error or ignores it. A wrong No hides the slider or makes a harness treat the model as text only, which for Pi and dsh is the same as today, but for Codex would be new (it sends pictures while nothing is set). In each case one tick by the user corrects it.

## How big

Small to medium, about two pull requests (an estimate): reading, keeping and passing on the fields (the Codex, Pi and dsh code already takes these facts), then showing them in Settings → Models. It does not change Sink's direction. It does change the rule in PROVIDERS.md that only the user says these things, so it needs the owner's yes.

## Recommendation

Worth doing, not urgent. The gain is for OpenRouter: its models would get their levels and pictures in Codex, Pi and dsh without a tick. For the owner's own servers nothing changes until they report it. Before building, look at one real answer from each of the owner's cloud providers.

## What was built (2026-12-25)

Looked up again that day: OpenRouter's docs and its real public list (489 models), Anthropic's docs, and llama-swap's source (v286). Google's and llama-swap's real answers were not tried.

- The five rules above hold. One is stricter: **a provider's No reaches no harness at all,** it is only shown. So a wrong No can't make Codex drop pictures it sends today.
- **Thinks without levels is only shown too.** In OpenRouter's list about 100 models think but give no choice of level, and Google's own format never names levels. A harness told "it thinks" would offer its own levels. The user can still set Thinks to Yes, as before.
- **Off comes only from a list that names `none`** (or Anthropic's `disabled`). In OpenRouter's list every model whose levels can be turned off names it. "Not mandatory" alone isn't used: llama-swap says that also when it doesn't know.
- `supported_efforts: null` means every level by OpenRouter's docs; no model in the list used it. Off alone is never offered.
- Sink has no Minimal level, so a reported Minimal is left out.
