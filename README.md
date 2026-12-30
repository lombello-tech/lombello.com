# lombello.com

Site da LOMBELLO TECH: uma página em português, com versão em inglês em `en/`.

HTML, CSS e WebGL2 sem dependências nem etapa de build. A cena está em `scene.js`; quando o navegador não tem GPU ou a pessoa prefere menos movimento, a página mostra uma imagem parada.

Só o selo do rodapé vem de fora: o AbuseIPDB o serve com a contagem atual de endereços denunciados e, com isso, vê o endereço IP de quem abre a página.

Para ver localmente:

```bash
python3 -m http.server
```

A publicação é feita pelo GitHub Pages a partir da branch `main`. A fonte Overpass é distribuída sob a SIL Open Font License (`assets/OFL.txt`).
