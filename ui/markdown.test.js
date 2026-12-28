import { assert, test } from 'orca/testing'
import { inline, markdown } from './markdown.js'

test('an agent can add no HTML, no script address and no attribute', () => {
  assert.equal(markdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>')
  assert.equal(markdown('[go](javascript:alert(1))'), '<p>[go](javascript:alert(1))</p>')
  assert.equal(markdown('[go](https://a.example/"onclick="x)'), '<p><a href="https://a.example/&quot;onclick=&quot;x" data-url>go</a></p>')
  assert.equal(markdown('```\n</code><script>\n```'), '<pre><code>&lt;/code&gt;&lt;script&gt;</code></pre>')
  assert.equal(inline('`<b>` \u00000\u0000'), '<code>&lt;b&gt;</code> 0')
})

test('draws what agents write', () => {
  assert.equal(inline('**14 trees** in `row_id`, _not_ in snake_case_name'), '<b>14 trees</b> in <code>row_id</code>, <i>not</i> in snake_case_name')
  assert.equal(markdown('Found:\n- one\n  more\n- two\n\n3. three'), '<p>Found:</p><ul><li>one\nmore</li><li>two</li></ul><ol start="3"><li>three</li></ol>')
  assert.equal(
    markdown('| Row | Trees |\n| --- | ---: |\n| A | 4 |'),
    '<div class="table" tabindex="0" role="region" aria-label="Table"><table><tr><th>Row</th><th>Trees</th></tr><tr><td>A</td><td>4</td></tr></table></div>'
  )
  assert.equal(markdown('See https://a.example/x?a=1&b=2.'), '<p>See <a href="https://a.example/x?a=1&amp;b=2" data-url>https://a.example/x?a=1&amp;b=2</a>.</p>')
  assert.equal(inline('See https://a.example.', false), 'See https://a.example.')
})
