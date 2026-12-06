import { useState, useCallback, useRef } from"react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from"@/components/ui/card";
import { Button } from"@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from"@/components/ui/tabs";
import { Badge } from"@/components/ui/badge";
import { Progress } from"@/components/ui/progress";
import { trpc } from"@/lib/trpc";
import { toast } from"sonner";
import { KnowledgeBase } from"@/components/KnowledgeBase";
import { LearningInsights } from"@/components/LearningInsights";
import { csvRow } from"@shared/csv";
import { 
  Upload, FileSpreadsheet, Sparkles, Loader2, Download, 
  CheckCircle2, XCircle, AlertTriangle, Database, 
  Users, Building2, Phone, Mail, Zap, Brain, FileText
} from"lucide-react";

type DataType = 'auto' | 'leads' | 'accounts' | 'contacts' | 'enrichment';
type ProcessingStatus = 'idle' | 'uploading' | 'analyzing' | 'processing' | 'complete' | 'error';

interface ProcessingResult {
  originalCount: number;
  cleanedCount: number;
  removedCount: number;
  issues: string[];
  cleanedData: any[];
  dataType: DataType;
}

export default function DataHub() {
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState<ProcessingStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ProcessingResult | null>(null);
  const [detectedType, setDetectedType] = useState<DataType>('auto');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processLeadsMutation = trpc.tools.processLeads.useMutation();
  // Knowledge-base upload moved into <KnowledgeBase />, next to the list it changes.

  // Only CSV is parseable — tools-router rejects .xlsx with an "export to CSV" error.
  // Filtering silently would leave a dropped file looking accepted but doing nothing.
  const acceptFiles = useCallback((incoming: File[]) => {
    if (incoming.length === 0) return;
    const accepted = incoming.filter(f => /\.csv$/i.test(f.name));
    const rejected = incoming.filter(f => !/\.csv$/i.test(f.name));
    if (rejected.some(f => /\.xlsx?$/i.test(f.name))) {
      toast.error('Excel files are not supported. Export to CSV and re-upload.');
    } else if (rejected.length > 0) {
      toast.error(`Skipped ${rejected.length} non-CSV file(s).`);
    }
    if (accepted.length > 0) {
      setFiles(accepted);
      setResult(null);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    acceptFiles(Array.from(e.dataTransfer.files));
  }, [acceptFiles]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    acceptFiles(Array.from(e.target.files ?? []));
  };

  const detectDataType = (headers: string[]): DataType => {
    const headerSet = new Set(headers.map(h => h.toLowerCase()));
    
    // Check for lead-specific fields
    if (headerSet.has('attendance') || headerSet.has('registration') || headerSet.has('webinar')) {
      return 'leads';
    }
    
    // Check for contact-specific fields
    if ((headerSet.has('firstname') || headerSet.has('first name')) && 
        (headerSet.has('email') || headerSet.has('phone'))) {
      return 'contacts';
    }
    
    // Check for account/company fields
    if (headerSet.has('domain') || headerSet.has('website') || 
        (headerSet.has('company') && headerSet.has('industry'))) {
      return 'accounts';
    }
    
    // Check for enrichment data
    if (headerSet.has('techstack') || headerSet.has('tech stack') || 
        headerSet.has('funding') || headerSet.has('revenue')) {
      return 'enrichment';
    }
    
    return 'auto';
  };

  const processFiles = async () => {
    if (files.length === 0) return;

    setStatus('uploading');
    setProgress(10);

    try {
      // Read file contents
      const fileContents: string[] = [];
      const fileNames: string[] = [];

      for (const file of files) {
        const content = await file.text();
        fileContents.push(content);
        fileNames.push(file.name);
      }

      setStatus('analyzing');
      setProgress(30);

      // Detect data type from first file
      const firstContent = fileContents[0];
      const firstLine = firstContent.split('\n')[0];
      const headers = firstLine.split(',').map(h => h.trim().replace(/^"|"$/g, ''));
      const detected = detectDataType(headers);
      setDetectedType(detected);

      setStatus('processing');
      setProgress(50);

      // Deterministic rule pipeline — no model call.
      const result = await processLeadsMutation.mutateAsync({
        fileContents,
        fileNames
      });

      setProgress(90);

      setResult({
        ...result,
        dataType: detected,
      });

      setStatus('complete');
      setProgress(100);
      // originalCount > 0 && cleanedCount === 0 means every row was filtered out —
      // downloadCleanedData below already treats that as a failure ("Nothing to
      // download"); this toast, shown first in the exact same run, was still calling
      // it a success. Status stays 'complete' so the issues list this message points
      // to is actually visible.
      if (result.originalCount > 0 && result.cleanedCount === 0) {
        toast.error(`Every row was filtered out of ${result.originalCount} uploaded. See the issues list below.`);
      } else {
        toast.success(`Processed ${result.cleanedCount} records successfully!`);
      }

    } catch (error) {
      // e.g. ".xlsx" uploads throw a specific "export to CSV" error server-side —
      // flattening every failure into one generic message would hide that actionable
      // reason behind advice ("try again") that cannot fix a file-format problem.
      console.error('Processing error:', error);
      setStatus('error');
      const message = error instanceof Error && error.message ? error.message : 'Failed to process files. Please try again.';
      toast.error(message);
    }
  };

  const downloadCleanedData = () => {
    if (!result?.cleanedData) return;
    if (result.cleanedData.length === 0) {
      // Every row got filtered out by processLeads (personal email, unqualified
      // title, or no contact info). A download here would be a header-less, empty
      // file with no indication anything went wrong.
      toast.error("Nothing to download — every row was filtered out. See the issues list below.");
      return;
    }

    // csvRow neutralizes a cell that starts with =, +, - or @ — Excel/Sheets read
    // that as a formula, not text, the moment this file is opened, and this data
    // came from an uploaded file nobody here typed themselves. See shared/csv.ts.
    const headers = Object.keys(result.cleanedData[0] || {});
    const csv = [
      headers.join(','),
      ...result.cleanedData.map(row => csvRow(headers.map(h => row[h] || '')))
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cleaned_data_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getDataTypeIcon = (type: DataType) => {
    switch (type) {
      case 'leads': return <Users className="h-4 w-4" />;
      case 'accounts': return <Building2 className="h-4 w-4" />;
      case 'contacts': return <Mail className="h-4 w-4" />;
      case 'enrichment': return <Database className="h-4 w-4" />;
      default: return <FileSpreadsheet className="h-4 w-4" />;
    }
  };

  const getDataTypeColor = (type: DataType) => {
    switch (type) {
      case 'leads': return 'bg-accent-subtle text-accent border-accent/30';
      case 'accounts': return 'bg-accent-subtle text-accent border-accent/30';
      case 'contacts': return 'bg-positive-subtle text-positive border-positive/30';
      case 'enrichment': return 'bg-caution-subtle text-caution border-caution/30';
      default: return 'bg-muted text-ink-muted border-border';
    }
  };

  return (
    <div className="text-foreground">
    <div className="container py-1 max-w-6xl">
      {/* Header */}
      <div className="mb-8">
        <div className="flex flex-wrap items-center gap-3 mb-2">
          <div className="p-2 bg-muted border border-border-strong rounded-md">
            <Brain className="h-6 w-6 text-accent" />
          </div>
          <div>
            <h1 className="text-xl font-semibold">AI Data Hub</h1>
            <p className="text-muted-foreground">
              Rule-based cleaning, plus the knowledge base and feedback that ground generated content
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Upload Section */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <Upload className="h-5 w-5 text-accent" />
                Upload Data
              </CardTitle>
              <CardDescription>
                Drop any CSV file - runs through the lead-cleaning pipeline (email/phone/company
                normalization, personal-email and unqualified-title filtering). The badge below
                is a heuristic header guess to help you sanity-check the upload, not a signal
                that changes how the file gets processed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div
                onDrop={handleDrop}
                onDragOver={(e) => e.preventDefault()}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-md p-8 text-center cursor-pointer transition-all ${files.length > 0 ? 'border-accent/30 bg-accent-subtle' : 'border-border hover:border-accent/30 hover:bg-accent-subtle'}`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv"
                  multiple
                  onChange={handleFileSelect}
                  className="hidden"
                />
                
                {files.length > 0 ? (
                  <div className="space-y-3">
                    <FileSpreadsheet className="h-12 w-12 mx-auto text-accent" />
                    <div>
                      <p className="font-medium">{files.length} file(s) selected</p>
                      <p className="text-sm text-muted-foreground">
                        {files.map(f => f.name).join(', ')}
                      </p>
                    </div>
                    {detectedType !== 'auto' && (
                      <Badge className={getDataTypeColor(detectedType)}>
                        {getDataTypeIcon(detectedType)}
                        <span className="ml-1 capitalize">{detectedType} Data Detected</span>
                      </Badge>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <Upload className="h-12 w-12 mx-auto text-muted-foreground" />
                    <div>
                      <p className="font-medium">Drop files here or click to browse</p>
                      <p className="text-sm text-muted-foreground">
                        CSV only — export Excel files to CSV first
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Processing Status */}
              {status !== 'idle' && status !== 'complete' && (
                <div className="mt-6 space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {status === 'uploading' && 'Uploading files...'}
                      {status === 'analyzing' && 'AI analyzing data structure...'}
                      {status === 'processing' && 'Applying smart transformations...'}
                    </span>
                    <span>{progress}%</span>
                  </div>
                  <Progress value={progress} className="h-2" />
                </div>
              )}

              {/* Action Buttons */}
              <div className="mt-6 flex flex-wrap gap-3">
                <Button
                  onClick={processFiles}
                  disabled={files.length === 0 || status === 'processing' || status === 'analyzing'}
                  className="flex-1"
                >
                  {status === 'processing' || status === 'analyzing' ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4 mr-2" />
                      Clean & Process
                    </>
                  )}
                </Button>
                
                {result && (
                  <Button
                    variant="outline"
                    onClick={downloadCleanedData}
                    disabled={result.cleanedData.length === 0}
                    title={result.cleanedData.length === 0 ? "Every row was filtered out — nothing to download" : undefined}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    {result.cleanedData.length === 0 ? "Nothing to Download" : "Download Clean Data"}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Results */}
          {result && (
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-positive" />
                  Processing Complete
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="text-center p-4 bg-muted/50 rounded-sm">
                    <p className="text-2xl font-semibold text-accent">{result.originalCount}</p>
                    <p className="text-sm text-muted-foreground">Total Records</p>
                  </div>
                  <div className="text-center p-4 bg-positive-subtle rounded-sm">
                    <p className="text-2xl font-semibold text-positive">{result.cleanedCount}</p>
                    <p className="text-sm text-muted-foreground">Cleaned</p>
                  </div>
                  <div className="text-center p-4 bg-critical-subtle rounded-sm">
                    <p className="text-2xl font-semibold text-critical">{result.removedCount}</p>
                    <p className="text-sm text-muted-foreground">Removed</p>
                  </div>
                </div>

                {result.issues.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium flex flex-wrap items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-caution" />
                      Issues Found ({result.issues.length})
                    </p>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {result.issues.slice(0, 10).map((issue, i) => (
                        <p key={i} className="text-xs text-muted-foreground bg-muted/50 px-2 py-1 rounded">
                          {issue}
                        </p>
                      ))}
                      {result.issues.length > 10 && (
                        <p className="text-xs text-muted-foreground">
                          +{result.issues.length - 10} more issues
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Sidebar - Processing Rules & Knowledge */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex flex-wrap items-center gap-2">
                <Zap className="h-4 w-4 text-caution" />
                Processing Rules
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { icon: <Mail className="h-4 w-4" />, label: 'Email validation & deduplication' },
                { icon: <Phone className="h-4 w-4" />, label: 'Phone number formatting' },
                { icon: <Building2 className="h-4 w-4" />, label: 'Company name standardization' },
                { icon: <Users className="h-4 w-4" />, label: 'Title normalization' },
                { icon: <Database className="h-4 w-4" />, label: 'Field mapping & merging' },
                { icon: <XCircle className="h-4 w-4" />, label: 'Personal email filtering' },
              ].map((rule, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  <div className="text-positive">{rule.icon}</div>
                  <span>{rule.label}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Was four static bullet points asserting what the AI learns from you, while
              the procedure that reads that record sat unrouted and no feedback was ever
              captured. Now it shows the actual record, and says so when it's empty. */}
          <LearningInsights />

        </div>
      </div>

      {/* Upload, list, search and removal in one place. Upload used to live in the
          sidebar on its own, so a document went in and was never seen again. */}
      <KnowledgeBase />
    </div>
    </div>
  );
}
