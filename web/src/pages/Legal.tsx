import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { aplicarMarca } from "../lib/marca";
import { onLink } from "../lib/router";
import { Assinatura } from "../components/Desenhos";

/** The version the sign-up records (auth.TERMOS_VERSAO): change both together, with the date below. Navid Medicina do
 *  Trabalho: the texts below are the occupational clinics' (the same structure and commitments as the psychology ones,
 *  written for a clinic, its team, its client companies and their employees), version 1 of this product. */
const VERSAO = 1;
const VIGENCIA = "2 de novembro de 2026";

type Contato = { email: string; whatsapp: string };
type Secao = { id: string; titulo: string; texto: ReactNode };

const L = ({ para, children }: { para: string; children: ReactNode }) => <a href={para} onClick={onLink(para)}>{children}</a>;

/** How to reach Navid's team: what the server has set up (NAVID_CONTATO_EMAIL, NAVID_SUPORTE_WHATSAPP), whichever
 *  exists. `privacidade`: the Privacy Policy, where it is also the way to the person in charge of the data. */
function Canais({ c, privacidade }: { c: Contato; privacidade: boolean }) {
  const encarregado = "Para falar sobre privacidade e proteção de dados, inclusive com o encarregado pelo tratamento de dados do Navid";
  if (c.email || c.whatsapp) return (
    <>
      {privacidade && <p>{encarregado}:</p>}
      <ul>
        {c.email && <li>E-mail: <a href={`mailto:${c.email}`}>{c.email}</a></li>}
        {c.whatsapp && <li>WhatsApp: <a href={`https://wa.me/${c.whatsapp}`} target="_blank" rel="noopener noreferrer">+{c.whatsapp}</a></li>}
      </ul>
    </>
  );
  return <p>{privacidade ? `${encarregado}, as clínicas` : "As clínicas"} e as suas equipes usam os canais de suporte informados na plataforma. Os colaboradores atendidos e as empresas clientes falam primeiro com a clínica, que é a responsável pelos seus dados.</p>;
}

const TERMOS: Secao[] = [
  { id: "o-que-e", titulo: "1. O que é o Navid", texto: <>
    <p>O Navid Medicina do Trabalho (“Navid”, “nós”) oferece, pela internet, ferramentas para clínicas de medicina e segurança do trabalho organizarem o seu trabalho: empresas clientes e colaboradores, atendimentos e exames ocupacionais, prontuário, ASO, PGR, PCMSO e documentos de saúde e segurança do trabalho, eventos do eSocial, faturas, financeiro, o portal das empresas clientes e a página ou o site da clínica.</p>
    <p>Estes Termos valem para quem cria uma clínica, para as pessoas da equipe que ela convida e para as pessoas das empresas clientes que entram no portal pelo convite da clínica. Ao criar uma conta ou usá-la, você concorda com eles e com a <L para="/privacidade">Política de Privacidade</L>.</p>
  </> },
  { id: "contas", titulo: "2. Contas e acesso", texto: <>
    <ul>
      <li>A clínica é criada por quem responde por ela, que responde também pelas pessoas que convida para a equipe.</li>
      <li>Cada conta é pessoal. Não empreste a senha nem os códigos que chegam por e-mail ou SMS; a equipe do Navid nunca pede nenhum dos dois.</li>
      <li>Num aparelho novo, a entrada da clínica pede um código ou o aplicativo autenticador. Marque “Confiar neste aparelho” só em aparelhos que só você usa.</li>
      <li>Avise a equipe do Navid se perceber um acesso que não reconhece.</li>
    </ul>
  </> },
  { id: "responsabilidades", titulo: "3. O que cabe à clínica", texto: <>
    <p>O Navid é uma ferramenta: o atendimento, as decisões clínicas e técnicas e o que fica registrado são da clínica e dos seus profissionais, que seguem os seus códigos de ética, as normas dos seus conselhos profissionais e as Normas Regulamentadoras, inclusive as que tratam do prontuário, do ASO e dos documentos de saúde e segurança do trabalho. Cabe à clínica:</p>
    <ul>
      <li>ter os profissionais com registro ativo nos seus conselhos profissionais;</li>
      <li>registrar só o necessário, com cuidado, e manter o prontuário pelo prazo que as normas exigem;</li>
      <li>informar os colaboradores atendidos e as empresas clientes sobre o uso da plataforma e colher os consentimentos que a lei e as normas pedem;</li>
      <li>revisar tudo o que a inteligência artificial sugerir antes de usar;</li>
      <li>definir o que cada pessoa da equipe pode ver e fazer.</li>
    </ul>
  </> },
  { id: "dados", titulo: "4. Dados das empresas e dos colaboradores: quem é responsável pelo quê", texto: <>
    <p>Pela Lei Geral de Proteção de Dados (Lei 13.709/2018), a clínica é a <b>controladora</b> dos dados que registra sobre as empresas clientes e os seus colaboradores: decide por que e como eles são usados. O Navid é o <b>operador</b>: trata esses dados só em nome da clínica e só para prestar o serviço. Como operador, o Navid se compromete a:</p>
    <ul>
      <li>usar os dados das empresas e dos colaboradores só conforme as instruções da clínica e estes Termos, nunca para fins próprios, publicidade ou venda;</li>
      <li>manter sigilo e limitar o acesso da própria equipe ao indispensável para operar, dar suporte ou cumprir a lei;</li>
      <li>adotar medidas de segurança, como criptografia, cópias de segurança cifradas, códigos de acesso e registro dos acessos;</li>
      <li>contratar outros fornecedores (suboperadores) só para partes do serviço, com o mesmo dever de sigilo, e manter a lista deles na Política de Privacidade;</li>
      <li>avisar a clínica, sem demora, de um incidente de segurança que possa afetar as pessoas cujos dados ela registra, e ajudar no que for preciso;</li>
      <li>ajudar a clínica a atender os pedidos dos titulares sobre os seus dados;</li>
      <li>ao fim do contrato, entregar uma cópia dos dados a quem tem direito, quando pedida, e apagá-los, guardando apenas o que a lei obrigar.</li>
    </ul>
  </> },
  { id: "ia", titulo: "5. Inteligência artificial", texto: <>
    <p>Os recursos de inteligência artificial são opcionais e servem para rascunhos e organização. Eles podem errar: nada vai para o prontuário, para um documento ou para a empresa cliente sem a revisão da clínica. Quando a clínica usa esses recursos, o texto de cada pedido é enviado à Anthropic, nos Estados Unidos, que não o usa para treinar modelos.</p>
  </> },
  { id: "plano", titulo: "6. Plano e pagamento", texto: <>
    <p>Durante a fase de testes, o uso é gratuito. Quando houver cobrança, o preço, o período grátis e a forma de pagamento aparecem na tela do plano antes de qualquer pagamento, e a mudança é avisada com antecedência. Sem pagamento depois do período grátis, a área da clínica fica pausada até a ativação do plano, e nada é apagado por isso.</p>
  </> },
  { id: "uso", titulo: "7. Uso adequado", texto: <>
    <p>Não é permitido usar o Navid para algo ilegal ou contrário à ética profissional, enviar mensagens em massa sem consentimento, tentar acessar dados de outras clínicas ou contas, nem prejudicar o funcionamento do serviço. Nesses casos o Navid pode suspender o acesso, avisando o motivo sempre que possível.</p>
  </> },
  { id: "servico", titulo: "8. Disponibilidade e mudanças no serviço", texto: <>
    <p>Trabalhamos para manter o Navid no ar e com cópias de segurança diárias, mas pode haver pausas para manutenção ou falhas fora do nosso controle. Os recursos podem mudar e melhorar com o tempo; o que tirar algo importante do seu trabalho será avisado com antecedência.</p>
  </> },
  { id: "encerrar", titulo: "9. Encerramento", texto: <>
    <p>A clínica pode encerrar a conta quando quiser, falando com a equipe do Navid. Antes, pode pedir uma cópia dos dados. O prontuário deve ser guardado pelo prazo exigido pelas normas (na medicina do trabalho, a NR-7 pede no mínimo 20 anos depois do desligamento do colaborador): combine com a equipe do Navid como mantê-lo durante esse prazo. Cópias de segurança cifradas podem permanecer pelo tempo descrito na Política de Privacidade e depois são apagadas.</p>
  </> },
  { id: "responsabilidade", titulo: "10. Responsabilidade", texto: <>
    <p>O Navid responde pelo serviço que presta, nos termos da lei. Não responde pelo conteúdo que a clínica registra, pelas decisões clínicas, pelo uso indevido de senhas pelos próprios usuários, nem por serviços de terceiros que a clínica escolher conectar (como meios de pagamento e emissores de nota fiscal), que seguem os termos deles.</p>
  </> },
  { id: "alteracoes", titulo: "11. Alterações destes Termos", texto: <>
    <p>Se estes Termos mudarem, a nova versão fica nesta página com a data, e mudanças importantes são avisadas antes de valer. Quando for preciso, pediremos um novo aceite.</p>
  </> },
  { id: "lei", titulo: "12. Lei e foro", texto: <>
    <p>Estes Termos seguem as leis brasileiras. Para quem usa o Navid como consumidor, vale o foro do seu domicílio.</p>
  </> },
];

const PRIVACIDADE: Secao[] = [
  { id: "papeis", titulo: "1. Quem cuida de quais dados", texto: <>
    <ul>
      <li><b>Clínicas, as suas equipes e visitantes do site do Navid:</b> o Navid Medicina do Trabalho é o controlador desses dados.</li>
      <li><b>Empresas clientes de uma clínica, os seus colaboradores e as pessoas que entram no portal da empresa:</b> a clínica é a controladora. O Navid é o operador, que guarda e processa os dados em nome da clínica. Para pedidos sobre esses dados, fale primeiro com a clínica; o Navid ajuda a clínica a responder.</li>
    </ul>
  </> },
  { id: "quais", titulo: "2. Quais dados", texto: <>
    <ul>
      <li><b>Conta:</b> nome, e-mail, celular, registro no conselho profissional (como o CRM), nome da clínica e a senha, guardada só como resumo criptográfico (nunca a senha em si).</li>
      <li><b>Segurança e uso:</b> entradas e saídas, a rede de onde vieram (sem o último trecho do endereço), o navegador, os aparelhos de confiança e o histórico do que a equipe abriu.</li>
      <li><b>O que a clínica registra:</b> as empresas clientes e a estrutura delas (unidades, setores, funções e riscos), os colaboradores, os atendimentos, os exames e o prontuário, o ASO, o PGR, o PCMSO e os documentos de saúde e segurança do trabalho, os eventos do eSocial, as faturas e o financeiro. Muitos desses são dados de saúde, que a lei chama de sensíveis e que ficam sob sigilo médico.</li>
      <li><b>Empresas clientes:</b> o que as pessoas de cada empresa registram e pedem no portal, como o cadastro dos colaboradores, os pedidos de exame e as respostas aos pedidos da clínica.</li>
    </ul>
  </> },
  { id: "para-que", titulo: "3. Para que usamos", texto: <>
    <ul>
      <li>prestar o serviço que a clínica contratou e que as empresas clientes usam;</li>
      <li>proteger as contas: códigos de acesso, limites de tentativas, avisos de segurança e registro de acessos;</li>
      <li>enviar o que faz parte do serviço, como códigos, avisos da conta e os lembretes que a clínica ligar;</li>
      <li>cumprir obrigações legais e responder a autoridades quando a lei exigir.</li>
    </ul>
    <p>Não vendemos dados, não fazemos publicidade com eles e não os usamos para treinar inteligência artificial.</p>
  </> },
  { id: "bases", titulo: "4. Bases legais", texto: <>
    <p>Tratamos os dados para executar o contrato com quem usa o Navid, cumprir obrigações legais, proteger as contas (legítimo interesse) e, quando for o caso, com consentimento. Os dados de saúde dos colaboradores são tratados pela clínica para a tutela da saúde, em procedimento realizado por profissional de saúde (LGPD, art. 11, II, f), e pelas demais bases que a clínica indicar. Consentimentos específicos, quando a clínica os pede, podem ser retirados a qualquer momento.</p>
  </> },
  { id: "compartilhamento", titulo: "5. Com quem compartilhamos", texto: <>
    <p>Só com fornecedores que nos ajudam a prestar o serviço, cada um com acesso ao necessário para a sua parte:</p>
    <ul>
      <li><b>Hospedagem:</b> Fly.io, com os servidores em São Paulo, onde ficam os dados.</li>
      <li><b>Cópias de segurança:</b> um serviço de armazenamento em nuvem, que recebe só cópias já cifradas no nosso servidor.</li>
      <li><b>E-mail e SMS:</b> o provedor de e-mail que entrega códigos e avisos e, quando o SMS está ligado, a Twilio.</li>
      <li><b>WhatsApp:</b> a Meta (WhatsApp Business), quando a clínica liga as mensagens pelo WhatsApp do Navid.</li>
      <li><b>Inteligência artificial:</b> a Anthropic, nos Estados Unidos, quando a clínica usa esses recursos.</li>
      <li><b>Pagamentos e nota fiscal:</b> a Asaas e a Focus NFe, quando a clínica conecta esses serviços.</li>
      <li><b>Notificações no celular:</b> o serviço de notificações do navegador ou do sistema do aparelho, quando a pessoa as liga.</li>
    </ul>
    <p>Também podemos compartilhar dados quando a lei ou uma ordem judicial exigir.</p>
  </> },
  { id: "exterior", titulo: "6. Transferência para outros países", texto: <>
    <p>Os dados ficam em servidores no Brasil. Alguns dos serviços acima funcionam fora do país, principalmente a inteligência artificial (Estados Unidos). Nesses casos, a transferência é feita com as garantias previstas na LGPD e só para a finalidade do recurso usado. A clínica pode escolher não usar esses recursos.</p>
  </> },
  { id: "seguranca", titulo: "7. Segurança", texto: <>
    <ul>
      <li>cada clínica num arquivo de dados só dela, separado das outras, em disco criptografado;</li>
      <li>senhas guardadas só como resumo criptográfico; sessões em cookies protegidos;</li>
      <li>códigos por e-mail ou aplicativo autenticador para entrar em aparelho novo;</li>
      <li>cópias de segurança cifradas antes de sair do servidor;</li>
      <li>cada pessoa da equipe da clínica vê só o que a sua função permite, e fica registrado quando ela abre um dado clínico;</li>
      <li>no portal, cada pessoa da empresa cliente vê só o que a empresa liberou para ela, e nunca o resultado dos exames: do ASO, só o apto ou inapto.</li>
    </ul>
    <p>Nenhum sistema é totalmente imune a falhas. Se um incidente puder trazer risco relevante, avisamos a clínica e, quando a lei pedir, a Autoridade Nacional de Proteção de Dados e as pessoas afetadas.</p>
  </> },
  { id: "tempo", titulo: "8. Por quanto tempo guardamos", texto: <>
    <ul>
      <li><b>Dados da conta e da clínica:</b> enquanto a conta existir. O prontuário segue o prazo das normas, de no mínimo 20 anos depois do desligamento do colaborador (NR-7), sob a responsabilidade da clínica.</li>
      <li><b>Registro de acessos:</b> 1 ano.</li>
      <li><b>Códigos de acesso:</b> valem 15 minutos e são apagados no dia seguinte.</li>
      <li><b>Cópias de segurança cifradas:</b> as diárias por 35 dias e as mensais por até 6 anos.</li>
    </ul>
  </> },
  { id: "direitos", titulo: "9. Os seus direitos", texto: <>
    <p>Você pode pedir confirmação de que tratamos os seus dados, acesso, correção, anonimização, bloqueio ou eliminação do que for desnecessário, portabilidade, informação sobre com quem compartilhamos e a revogação de consentimentos (LGPD, art. 18). Os colaboradores atendidos e as pessoas das empresas clientes fazem esses pedidos à clínica. As clínicas e as suas equipes corrigem boa parte dos dados na própria plataforma e podem pedir o resto ao Navid.</p>
  </> },
  { id: "criancas", titulo: "10. Crianças e adolescentes", texto: <>
    <p>Quando o colaborador atendido é adolescente, como um jovem aprendiz, a clínica trata os dados no melhor interesse dele, como pede a lei.</p>
  </> },
  { id: "cookies", titulo: "11. Cookies e armazenamento no navegador", texto: <>
    <p>Usamos só o necessário para funcionar: o cookie da sessão (até 30 dias), o do aparelho de confiança (30 dias, quando você marca) e o da área administrativa do Navid. O navegador também guarda preferências e rascunhos do que você está escrevendo. Não usamos cookies de publicidade nem de rastreamento.</p>
  </> },
  { id: "mudancas", titulo: "12. Mudanças nesta Política", texto: <>
    <p>Quando esta Política mudar, a nova versão fica nesta página com a data, e mudanças importantes são avisadas antes de valer.</p>
  </> },
];

/** Navid's Terms of Use (/termos) and Privacy Policy (/privacidade): public, the same for everyone. */
export default function Legal({ pagina }: { pagina: "termos" | "privacidade" }) {
  const termos = pagina === "termos";
  const titulo = termos ? "Termos de Uso" : "Política de Privacidade";
  const [contato, setContato] = useState<Contato | null>(null);
  useEffect(() => { aplicarMarca(null); document.title = `${titulo} | Navid`; window.scrollTo(0, 0); }, [titulo]);
  useEffect(() => { api.get<Contato>("/auth/navid").then(setContato, () => setContato({ email: "", whatsapp: "" })); }, []);
  const secoes = termos ? TERMOS : PRIVACIDADE;
  return (
    <div className="legal">
      <header className="legal-topo">
        <a href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={104} /></a>
        <nav aria-label="Documentos" className="legal-abas">
          <a href="/termos" onClick={onLink("/termos")} aria-current={termos ? "page" : undefined}>Termos de Uso</a>
          <a href="/privacidade" onClick={onLink("/privacidade")} aria-current={termos ? undefined : "page"}>Privacidade</a>
        </nav>
      </header>
      <main id="conteudo" className="legal-corpo">
        <h1>{titulo}</h1>
        <p className="muted small">Versão {VERSAO}, em vigor desde {VIGENCIA}.</p>
        <p className="legal-lead">{termos
          ? "As regras para usar o Navid, em linguagem direta: o que a plataforma faz, o que cabe à clínica e como cuidamos dos dados das empresas e dos colaboradores."
          : "Como o Navid trata dados pessoais, de quem é a responsabilidade por eles e como exercer os seus direitos."}</p>
        <nav aria-label="Nesta página" className="legal-indice">
          <ol>{secoes.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.titulo.replace(/^\d+\.\s*/, "")}</a></li>)}</ol>
        </nav>
        {secoes.map((s) => <section key={s.id} id={s.id} aria-labelledby={`${s.id}-t`}><h2 id={`${s.id}-t`}>{s.titulo}</h2>{s.texto}</section>)}
        <section id="contato" aria-labelledby="contato-t">
          <h2 id="contato-t">{termos ? "Contato" : "Encarregado e contato"}</h2>
          {contato && <Canais c={contato} privacidade={!termos} />}
        </section>
      </main>
    </div>
  );
}
