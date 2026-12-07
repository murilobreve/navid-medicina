# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **A clínica de medicina do trabalho** (uso diário do sistema): dono ou médico responsável, recepção, enfermagem, fonoaudiologia, psicologia, engenharia de segurança e financeiro. Trabalham com fila no balcão; a maioria não é de tecnologia.
- **O RH da empresa cliente** (portal da empresa): cadastra colaboradores, pede e acompanha exames, baixa ASOs e faturas. Usa de vez em quando, muitas vezes pelo celular.
- **Quem chega pelas páginas públicas** (confirmado em 07/12/2026):
  - na página inicial do Navid (`/`): o dono ou sócio de uma clínica de medicina do trabalho, avaliando o sistema;
  - no site de cada clínica (`/c/<clínica>`, o "Meu site"): alguém do RH ou da direção de uma empresa que precisa contratar exames ocupacionais, PCMSO, PGR e eSocial, e quer pedir uma proposta.

## Product Purpose

Navid Medicina do Trabalho organiza a clínica de saúde ocupacional de ponta a ponta: do pedido do RH ao ASO assinado, com exames ocupacionais e complementares, audiometria, avaliação psicossocial, PGR, PCMSO, eSocial, faturamento por empresa e um portal para o RH de cada empresa cliente. Dá certo quando a clínica atende a fila sem planilha, emite o ASO dentro da norma e a empresa cliente acompanha tudo sem telefonar.

## Positioning

As regras da NR-7 e da NR-1 e os prazos do eSocial são aplicados pelo próprio sistema em cada passo (periodicidade, exames por risco, sigilo médico por função, prazos), e cada empresa cliente tem o seu portal. A clínica também ganha um site próprio, feito para as empresas pedirem proposta.

## Operating Context

- Recepção com fila: chegada, triagem, exames complementares, exame clínico, ASO.
- Documentos que saem impressos: ASO, guia do colaborador, PGR, PCMSO, proposta comercial, fatura.
- Contato comercial das clínicas com as empresas é por WhatsApp e proposta.
- O site de cada clínica leva o nome, a logo, a cor, as fotos e os serviços dela; o conteúdo é montado em "Meu site".

## Capabilities and Constraints

- Um servidor atende várias clínicas; cada uma tem dados, cor e site próprios.
- Na fase atual o uso é gratuito ("Gratuito durante a fase de testes"); não há tabela de preços publicada.
- Fora do ar hoje, e que nenhuma página pode prometer: envio direto ao eSocial, assinatura digital ICP-Brasil do ASO, integração com laboratórios, WhatsApp automático, NFS-e das faturas, aplicativo do trabalhador.
- Textos em português do Brasil.

## Brand Commitments

- Nome: Navid Medicina do Trabalho.
- Símbolo: a cabeça de quem trabalha sob o capacete âmbar; na assinatura, o "i" de navid usa o capacete (`web/src/desenhos/marca/`).
- O sistema por dentro usa a paleta "Petróleo e sinal" (cinzas neutros, petróleo, âmbar só na marca e nos sinais). O dono pediu tom firme e sério, não azul claro e leve.
- Referências visuais dadas pelo dono para as páginas públicas (07/12/2026): três landing pages de saúde com foto de profissional no topo, cartões grandes de cantos arredondados e uma cor forte de saúde. São inspiração, não cópia.

## Evidence on Hand

- Telas reais do sistema (capturas em `web/public/lp/`), ícones e cenas próprios (`web/src/desenhos/`).
- Uma clínica piloto está testando; pode-se dizer que o sistema está em teste com clínica real, sem citar o nome.
- Não existem: clientes citáveis, depoimentos, números de uso, selos ou prêmios. Nenhuma página deve inventá-los.
- Fotos: não há fotos próprias. O dono autorizou fotos de banco de imagens gratuito, a serem trocadas por fotos reais depois.

## Product Principles

1. A norma primeiro: o que a NR-7, a NR-1 e o eSocial pedem aparece como passo do trabalho, não como aviso.
2. Dizer onde olhar: cada tela e cada página aponta a próxima ação.
3. Sigilo médico é função: cada pessoa vê só o que a função dela permite.
4. Nada de promessa que o sistema não cumpre.
5. A clínica aparece com a cara dela para as empresas; o Navid fica discreto.
