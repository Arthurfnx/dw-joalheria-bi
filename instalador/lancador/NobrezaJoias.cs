// Nobreza Jóias — lançador para Windows ("Nobreza Jóias.exe").
//
// Compilado pelo csc.exe do .NET Framework que já vem no Windows (C# 5, sem
// SDK). Fica em <raiz>\programa\ e:
//   1. garante uma única execução por instalação (mutex com o caminho da raiz);
//   2. roda o node.exe do pacote com app\lancador\scripts\local\lancador.js,
//      que sobe o PostgreSQL portátil, faz o backup, aplica as migrations e
//      inicia o servidor do sistema em 127.0.0.1;
//   3. abre o Microsoft Edge em modo aplicativo, com um perfil próprio;
//   4. quando a última janela desse perfil fecha, pede ao lançador Node que
//      pare o servidor e o banco.
//
// Argumentos:
//   --sem-janela   não abre o Edge; fica rodando até receber --parar (testes).
//   --parar        pede à execução em andamento que encerre e espera o fim
//                  (usado pelo instalador antes de trocar os arquivos).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Nobreza Jóias")]
[assembly: System.Reflection.AssemblyProduct("Nobreza Jóias")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace NobrezaJoias
{
    internal static class Programa
    {
        private const string Titulo = "Nobreza Jóias";

        private static string pastaPrograma;
        private static string raiz;
        private static string perfilEdge;
        private static string arquivoLog;
        private static string nomeBase;

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            pastaPrograma = Path.GetDirectoryName(Application.ExecutablePath);
            raiz = Path.GetFullPath(Path.Combine(pastaPrograma, ".."));
            perfilEdge = Path.Combine(raiz, "edge");
            arquivoLog = Path.Combine(Path.Combine(raiz, "logs"), "janela.log");
            nomeBase = "NobrezaJoias_" + Resumo(raiz.ToLowerInvariant());

            bool semJanela = Array.IndexOf(args, "--sem-janela") >= 0;
            if (Array.IndexOf(args, "--parar") >= 0) return PedirParada();

            bool primeiro;
            using (Mutex mutex = new Mutex(true, "Local\\" + nomeBase, out primeiro))
            {
                if (!primeiro)
                {
                    if (!semJanela) AbrirJanelaDaExecucaoAtual();
                    return 0;
                }
                try
                {
                    return new Execucao(semJanela).Rodar();
                }
                finally
                {
                    mutex.ReleaseMutex();
                }
            }
        }

        internal static string Raiz { get { return raiz; } }
        internal static string PastaPrograma { get { return pastaPrograma; } }
        internal static string PerfilEdge { get { return perfilEdge; } }
        internal static string NomeBase { get { return nomeBase; } }

        internal static void Registrar(string mensagem)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(arquivoLog));
                File.AppendAllText(arquivoLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + mensagem + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        internal static void Avisar(string mensagem, bool erro)
        {
            MessageBox.Show(mensagem, Titulo, MessageBoxButtons.OK, erro ? MessageBoxIcon.Error : MessageBoxIcon.Information);
        }

        private static string Resumo(string texto)
        {
            using (SHA1 sha = SHA1.Create())
            {
                byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes(texto));
                return BitConverter.ToString(h, 0, 8).Replace("-", "");
            }
        }

        private static int PedirParada()
        {
            EventWaitHandle parar;
            if (!EventWaitHandle.TryOpenExisting("Local\\" + nomeBase + "_Parar", out parar)) return 0;
            using (parar) parar.Set();
            // Espera a execução em andamento liberar o mutex (até 2 minutos).
            using (Mutex mutex = new Mutex(false, "Local\\" + nomeBase))
            {
                try
                {
                    if (mutex.WaitOne(TimeSpan.FromMinutes(2))) { mutex.ReleaseMutex(); return 0; }
                }
                catch (AbandonedMutexException) { return 0; }
            }
            return 1;
        }

        /// <summary>Segunda abertura: espera a primeira ficar pronta e abre outra janela do mesmo perfil.</summary>
        private static void AbrirJanelaDaExecucaoAtual()
        {
            EventWaitHandle pronto;
            if (EventWaitHandle.TryOpenExisting("Local\\" + nomeBase + "_Pronto", out pronto))
            {
                using (pronto) pronto.WaitOne(TimeSpan.FromMinutes(3));
            }
            string url = UrlDaConfiguracao();
            if (url == null) return;
            if (!Edge.Abrir(url)) AbrirNoNavegadorPadrao(url);
        }

        internal static string UrlDaConfiguracao()
        {
            try
            {
                string json = File.ReadAllText(Path.Combine(Path.Combine(raiz, "config"), "nobreza.json"));
                Match m = Regex.Match(json, "\"portaApp\"\\s*:\\s*(\\d+)");
                return m.Success ? "http://127.0.0.1:" + m.Groups[1].Value : null;
            }
            catch { return null; }
        }

        internal static void AbrirNoNavegadorPadrao(string url)
        {
            try { Process.Start(url); } catch { }
        }
    }

    /// <summary>Uma execução do sistema: processo Node, janela do Edge e encerramento.</summary>
    internal sealed class Execucao
    {
        private readonly bool semJanela;
        private readonly EventWaitHandle eventoParar;
        private readonly EventWaitHandle eventoPronto;
        private Process node;
        private string url;
        private string erro;
        private readonly ManualResetEvent terminou = new ManualResetEvent(false);
        private readonly ManualResetEvent ficouPronto = new ManualResetEvent(false);
        private FormularioAndamento andamento;

        public Execucao(bool semJanela)
        {
            this.semJanela = semJanela;
            eventoParar = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\" + Programa.NomeBase + "_Parar");
            eventoParar.Reset();
            eventoPronto = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\" + Programa.NomeBase + "_Pronto");
            eventoPronto.Reset();
        }

        public int Rodar()
        {
            Programa.Registrar("Início.");
            if (!IniciarNode()) return 1;

            if (!semJanela)
            {
                andamento = new FormularioAndamento();
                andamento.Shown += delegate
                {
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        WaitHandle.WaitAny(new WaitHandle[] { ficouPronto, terminou });
                        try { andamento.BeginInvoke(new MethodInvoker(andamento.Close)); } catch { }
                    });
                };
                Application.Run(andamento);
            }
            else
            {
                WaitHandle.WaitAny(new WaitHandle[] { ficouPronto, terminou });
            }

            if (url == null)
            {
                string mensagem = erro ?? "O sistema não pôde ser iniciado. Veja a pasta logs em " + Programa.Raiz + ".";
                Programa.Registrar("Falha: " + mensagem);
                if (semJanela) Console.Error.WriteLine(mensagem); else Programa.Avisar(mensagem, true);
                terminou.WaitOne(TimeSpan.FromSeconds(90));
                return 1;
            }

            eventoPronto.Set();
            Programa.Registrar("Pronto em " + url + ".");
            string motivo;
            if (semJanela)
            {
                int i = WaitHandle.WaitAny(new WaitHandle[] { eventoParar, terminou });
                motivo = i == 0 ? "parada pedida" : "o lançador terminou";
            }
            else
            {
                motivo = AcompanharJanela();
            }
            Programa.Registrar("Encerrando: " + motivo + ".");
            Encerrar();
            if (erro != null && !semJanela && motivo == "o lançador terminou") Programa.Avisar(erro, true);
            return erro == null ? 0 : 1;
        }

        private bool IniciarNode()
        {
            string nodeExe = Path.Combine(Path.Combine(Programa.PastaPrograma, "node"), "node.exe");
            string script = Path.Combine(Programa.PastaPrograma, @"app\lancador\scripts\local\lancador.js");
            ProcessStartInfo info = new ProcessStartInfo(nodeExe, "\"" + script + "\"");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardInput = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.WorkingDirectory = Programa.PastaPrograma;
            info.EnvironmentVariables["NOBREZA_RAIZ"] = Programa.Raiz;
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("NOBREZA_BACKUPS")))
            {
                string documentos = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                info.EnvironmentVariables["NOBREZA_BACKUPS"] = Path.Combine(Path.Combine(documentos, "Nobreza Jóias"), "Backups");
            }
            node = new Process();
            node.StartInfo = info;
            node.EnableRaisingEvents = true;
            node.OutputDataReceived += AoReceberLinha;
            node.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Programa.Registrar("node: " + e.Data); };
            node.Exited += delegate { terminou.Set(); };
            try
            {
                if (!node.Start()) throw new InvalidOperationException("node.exe não iniciou.");
            }
            catch (Exception ex)
            {
                Programa.Registrar("Falha ao iniciar node.exe: " + ex.Message);
                string mensagem = "Arquivos do programa estão faltando ou danificados. Instale o Nobreza Jóias de novo.";
                if (semJanela) Console.Error.WriteLine(mensagem); else Programa.Avisar(mensagem, true);
                return false;
            }
            node.BeginOutputReadLine();
            node.BeginErrorReadLine();
            return true;
        }

        private void AoReceberLinha(object remetente, DataReceivedEventArgs e)
        {
            string linha = e.Data;
            if (linha == null) return;
            if (linha.StartsWith("ETAPA "))
            {
                if (andamento != null) andamento.MostrarEtapa(linha.Substring(6));
            }
            else if (linha.StartsWith("PRONTO "))
            {
                url = linha.Substring(7).Trim();
                ficouPronto.Set();
            }
            else if (linha.StartsWith("ERRO "))
            {
                erro = linha.Substring(5);
            }
        }

        /// <summary>Abre o Edge e espera a última janela do perfil fechar (ou parada pedida, ou fim do lançador).</summary>
        private string AcompanharJanela()
        {
            if (!Edge.Abrir(url))
            {
                Programa.AbrirNoNavegadorPadrao(url);
                Application.Run(new FormularioSemEdge(url, eventoParar));
                return "janela de controle fechada";
            }
            DateTime inicio = DateTime.Now;
            bool viuJanela = false;
            while (true)
            {
                int i = WaitHandle.WaitAny(new WaitHandle[] { eventoParar, terminou }, 1500);
                if (i == 0) { Edge.FecharPerfil(); return "parada pedida"; }
                if (i == 1) { Edge.FecharPerfil(); return "o lançador terminou"; }
                bool temJanela = Edge.PerfilTemJanela();
                if (temJanela) viuJanela = true;
                if (!temJanela && (viuJanela || (DateTime.Now - inicio).TotalSeconds > 60))
                {
                    Edge.FecharPerfil();
                    return "janela fechada";
                }
            }
        }

        private void Encerrar()
        {
            try
            {
                if (!node.HasExited)
                {
                    node.StandardInput.WriteLine("PARAR");
                    node.StandardInput.Flush();
                    if (!node.WaitForExit(90000))
                    {
                        Programa.Registrar("O lançador não terminou a tempo; encerrando à força.");
                        node.Kill();
                    }
                }
            }
            catch (Exception ex)
            {
                Programa.Registrar("Falha ao encerrar: " + ex.Message);
            }
            eventoPronto.Reset();
        }
    }

    /// <summary>Janela do Microsoft Edge em modo aplicativo, com perfil próprio na pasta do sistema.</summary>
    internal static class Edge
    {
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        private static string Executavel()
        {
            string[] chaves =
            {
                @"HKEY_CURRENT_USER\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe",
                @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe",
            };
            foreach (string chave in chaves)
            {
                try
                {
                    string valor = Microsoft.Win32.Registry.GetValue(chave, "", null) as string;
                    if (!string.IsNullOrEmpty(valor) && File.Exists(valor.Trim('"'))) return valor.Trim('"');
                }
                catch { }
            }
            string[] pastas =
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            };
            foreach (string pasta in pastas)
            {
                if (string.IsNullOrEmpty(pasta)) continue;
                string caminho = Path.Combine(pasta, @"Microsoft\Edge\Application\msedge.exe");
                if (File.Exists(caminho)) return caminho;
            }
            return null;
        }

        public static bool Abrir(string url)
        {
            string exe = Executavel();
            if (exe == null) return false;
            Directory.CreateDirectory(Programa.PerfilEdge);
            string argumentos = "--app=" + url +
                " --user-data-dir=\"" + Programa.PerfilEdge + "\"" +
                " --no-first-run --no-default-browser-check --start-maximized";
            try
            {
                ProcessStartInfo info = new ProcessStartInfo(exe, argumentos);
                info.UseShellExecute = false;
                Process.Start(info);
                return true;
            }
            catch (Exception ex)
            {
                Programa.Registrar("Falha ao abrir o Edge: " + ex.Message);
                return false;
            }
        }

        /// <summary>Processos msedge.exe que usam o perfil do sistema (pela linha de comando).</summary>
        private static List<int> ProcessosDoPerfil()
        {
            List<int> ids = new List<int>();
            string perfil = Programa.PerfilEdge.ToLowerInvariant();
            try
            {
                using (ManagementObjectSearcher busca = new ManagementObjectSearcher(
                    "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe'"))
                {
                    foreach (ManagementObject p in busca.Get())
                    {
                        string linha = p["CommandLine"] as string;
                        if (linha != null && linha.ToLowerInvariant().Contains(perfil))
                            ids.Add(Convert.ToInt32(p["ProcessId"]));
                        p.Dispose();
                    }
                }
            }
            catch (Exception ex)
            {
                Programa.Registrar("Falha ao listar processos do Edge: " + ex.Message);
            }
            return ids;
        }

        public static bool PerfilTemJanela()
        {
            List<int> ids = ProcessosDoPerfil();
            if (ids.Count == 0) return false;
            bool achou = false;
            EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (ids.Contains((int)pid) && IsWindowVisible(h) && GetWindowTextLength(h) > 0)
                {
                    achou = true;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return achou;
        }

        /// <summary>Encerra os processos do Edge que sobraram com o perfil do sistema (nunca os do usuário).</summary>
        public static void FecharPerfil()
        {
            foreach (int id in ProcessosDoPerfil())
            {
                try { Process.GetProcessById(id).Kill(); } catch { }
            }
        }
    }

    internal sealed class FormularioAndamento : Form
    {
        private readonly Label rotulo;

        public FormularioAndamento()
        {
            Text = "Nobreza Jóias";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(420, 130);
            ShowInTaskbar = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Label titulo = new Label();
            titulo.Text = "Nobreza Jóias";
            titulo.Font = new Font("Segoe UI", 14F, FontStyle.Bold);
            titulo.AutoSize = true;
            titulo.Location = new Point(20, 18);

            rotulo = new Label();
            rotulo.Text = "Abrindo o sistema…";
            rotulo.Font = new Font("Segoe UI", 10F);
            rotulo.AutoSize = false;
            rotulo.Size = new Size(380, 24);
            rotulo.Location = new Point(20, 58);

            ProgressBar barra = new ProgressBar();
            barra.Style = ProgressBarStyle.Marquee;
            barra.MarqueeAnimationSpeed = 30;
            barra.Size = new Size(380, 14);
            barra.Location = new Point(20, 92);

            Controls.Add(titulo);
            Controls.Add(rotulo);
            Controls.Add(barra);
        }

        public void MostrarEtapa(string texto)
        {
            try
            {
                if (IsHandleCreated) BeginInvoke(new MethodInvoker(delegate { rotulo.Text = texto; }));
            }
            catch { }
        }
    }

    /// <summary>Sem o Edge: o sistema abre no navegador padrão e esta janela controla o encerramento.</summary>
    internal sealed class FormularioSemEdge : Form
    {
        public FormularioSemEdge(string url, EventWaitHandle parar)
        {
            Text = "Nobreza Jóias";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(440, 140);

            Label texto = new Label();
            texto.Text = "O sistema está aberto no navegador, no endereço " + url +
                ".\nPara encerrar o sistema, clique em Encerrar.";
            texto.Font = new Font("Segoe UI", 10F);
            texto.Size = new Size(400, 60);
            texto.Location = new Point(20, 18);

            Button encerrar = new Button();
            encerrar.Text = "Encerrar";
            encerrar.Size = new Size(110, 32);
            encerrar.Location = new Point(310, 92);
            encerrar.Click += delegate { Close(); };

            Controls.Add(texto);
            Controls.Add(encerrar);

            System.Windows.Forms.Timer relogio = new System.Windows.Forms.Timer();
            relogio.Interval = 1000;
            relogio.Tick += delegate { if (parar.WaitOne(0)) Close(); };
            relogio.Start();
        }
    }
}
