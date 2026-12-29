# Sink — Preview

How the Preview Module shows documents and web pages. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Documents

- Preview shows documents. Preview also shows plain text files.
- Preview shows any other text-based code file as plain text.
- Markdown, PDF, Word (.docx), rich text (.rtf), images and plain text are shown natively, with no web engine.
- Preview shows a CSV file as a table, read-only, drawing only the rows on screen.
- A document shown in Preview updates by itself when the file changes on disk. Preview watches only the file it shows.
- **Open in Code Editor** opens the shown file in the Code Editor. **Open in Code Editor** is offered for Markdown, HTML and CSV files, and for every file shown as plain text.
- Preview's zoom is a Preview Module option. The zoom scales the shown document (see `APP-BASICS.md`).
- Preview's zoom is one zoom for every document.
- While a document is shown, a zoom menu in the Preview Panel's toolbar shows the zoom, such as 100%, and offers **Bigger**, **Smaller** and **Default Size**. The zoom menu changes the same Preview Module option.
- **Close document** closes the shown document. Preview then shows the web page it showed before, or nothing yet with its address field. An HTML file has the address field itself (issue 216).
- **Ask Agent**, on right-click on a selection, adds the selected text to the composer together with the file's path. Line numbers are added only when Sink knows them for sure. Nothing is sent.

## Web pages

- Preview shows the web app being built, at its local address.
- Preview has an address field for local addresses: this Mac and the home network. The address field offers the QR button for Open on iPhone (see `RUN.md`).
- A link to any other address opens in the default browser.
- Preview loads the web engine only while an HTML file or a web page is shown.
- An HTML file shows the same way as a web page.
- **Reload** reloads the page.
- A size picker next to the address field shows the web page at one of five widths: **Fit**, **Phone** (390 points), **Tablet** (820 points), **Desktop** (1440 points) or **Custom**, a width the user types.
- **Fit** is the default. **Fit** fills the Preview Panel.
- A page width larger than the Preview Panel is scaled down to fit the Preview Panel.
- Preview remembers the chosen size per project.
- The size picker applies only to web pages and HTML files, never to other documents.
- Web pages and HTML files have no zoom.
- **Auto reload** is a Preview Module option, Off by default. While **Auto reload** is On, the web page reloads by itself when files in the working folder change. Files that Git ignores don't trigger a reload.
- When Preview loads again after being released, the same page loads again. Scroll position and form input are not kept.
